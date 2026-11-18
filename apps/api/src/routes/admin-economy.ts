import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { economyConfig, type Db, type Settings } from '@pixpedia/db';
import {
  ECONOMY_KEYS,
  dropRatesReport,
  isEconomyKey,
  parseEconomyValue,
  resolveEconomy,
  type DropRatesInput,
  type Rarity,
} from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { findSeason, setSeasonEconomy } from '../services/season-planner';
import { listJobRequests, requestJob } from './admin-catalogue';

const reason = z.string().trim().min(3).max(300);

/**
 * Économie et duel dans le dashboard : `economy_config` global ou par saison, chaque changement
 * versionné (valeur avant et après, auteur, raison, diff), simulations (`sim:economy`,
 * `sim:duel`) lancées par le worker, statistiques des duels (§23.5).
 */
export const adminEconomyRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = { preHandler: requireAdmin };
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError)
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    throw err;
  };

  /** Réglages en vigueur (global ou saison), avec leur provenance, et la liste des saisons. */
  app.get('/admin/economy/overview', guard, async (req, reply) => {
    const q = z
      .object({
        season: z
          .string()
          .regex(/^S\d{1,3}$/)
          .optional(),
      })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const season = q.data.season ? await findSeason(db, q.data.season).catch(() => null) : null;
    if (q.data.season && !season) return reply.code(404).send({ error: 'season_not_found' });
    const rows = await db
      .select({
        key: economyConfig.key,
        value: economyConfig.value,
        seasonId: economyConfig.seasonId,
      })
      .from(economyConfig)
      .orderBy(desc(economyConfig.updatedAt));
    const { config, sources } = resolveEconomy(rows, season?.id ?? null);
    const { rows: seasons } = await db.execute<{ code: string; name: string; status: string }>(
      sql`select code, name, status from seasons order by starts_at`,
    );
    return {
      season: season ? { code: season.code, status: season.status } : null,
      seasons,
      entries: ECONOMY_KEYS.map((key) => ({ key, value: config[key], source: sources[key] })),
    };
  });

  /**
   * Changer un réglage (global ou d'une saison ; `value: null` = revenir au réglage hérité).
   * Une saison lancée refuse les changements (planificateur).
   */
  app.put('/admin/economy/:key', guard, async (req, reply) => {
    const key = (req.params as { key: string }).key;
    if (!isEconomyKey(key)) return reply.code(404).send({ error: 'unknown_economy_key' });
    const b = z
      .object({
        season: z
          .string()
          .regex(/^S\d{1,3}$/)
          .nullable(),
        value: z.unknown(),
        reason,
      })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      const seasonId = b.data.season ? (await findSeason(db, b.data.season)).id : null;
      const { rows: before } = await db.execute<{ value: unknown }>(sql`
        select value from economy_config where coalesce(season_id, 0) = ${seasonId ?? 0} and key = ${key}
      `);
      const value = b.data.value ?? null;
      if (b.data.season) {
        await setSeasonEconomy(db, settings, b.data.season, key, value, req.staff!.id);
      } else if (value === null) {
        await db.execute(sql`delete from economy_config where season_id is null and key = ${key}`);
      } else {
        const parsed = parseEconomyValue(key, value);
        if (!parsed.ok)
          throw new ApiError(400, 'invalid_economy_value', { key, detail: parsed.error });
        await db.execute(sql`
          insert into economy_config (season_id, key, value, updated_by, updated_at)
          values (null, ${key}, ${JSON.stringify(parsed.value)}::jsonb, ${req.staff!.id}, now())
          on conflict (coalesce(season_id, 0), key)
          do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()
        `);
      }
      settings.invalidate();
      await db.execute(sql`
        insert into economy_config_history (season_id, key, before, after, admin_id, reason, created_at)
        values (${seasonId}, ${key}, ${before[0] ? JSON.stringify(before[0].value) : null}::jsonb,
          ${value === null ? null : JSON.stringify(value)}::jsonb, ${req.staff!.id}, ${b.data.reason}, ${now()})
      `);
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.get('/admin/economy/history', guard, async (req, reply) => {
    const q = z.object({ key: z.string().max(60).optional() }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      select h.id, h.key, s.code as season, h.before, h.after, u.username as by, h.reason, h.created_at
      from economy_config_history h
      left join seasons s on s.id = h.season_id left join users u on u.id = h.admin_id
      ${q.data.key ? sql`where h.key = ${q.data.key}` : sql``}
      order by h.created_at desc, h.id desc limit 100
    `);
    return { history: rows };
  });

  const simulation = z
    .object({
      players: z.number().int().min(10).max(2000).default(200),
      days: z.number().int().min(7).max(728).default(364),
      season: z
        .string()
        .regex(/^S\d{1,3}$/)
        .optional(),
      /** Réglages à essayer, sans rien enregistrer (`{ "recycle.weeklyCap": 800 }`). */
      config: z.record(z.string(), z.unknown()).optional(),
    })
    .strict();

  app.post('/admin/economy/simulate', guard, async (req, reply) => {
    const b = simulation.safeParse(req.body ?? {});
    if (!b.success) return sendInvalid(reply, b.error);
    for (const [key, value] of Object.entries(b.data.config ?? {})) {
      if (!isEconomyKey(key)) return reply.code(400).send({ error: 'unknown_economy_key', key });
      const parsed = parseEconomyValue(key, value);
      if (!parsed.ok)
        return reply.code(400).send({ error: 'invalid_economy_value', key, detail: parsed.error });
    }
    const seasonId = b.data.season
      ? (await findSeason(db, b.data.season).catch(() => null))?.id
      : undefined;
    const id = await requestJob(
      db,
      'sim-economy',
      { players: b.data.players, days: b.data.days, season: seasonId, config: b.data.config },
      req.staff!.id,
      now(),
    );
    return { id };
  });
  /**
   * Taux de drop observés comparés aux taux attendus (audit A3), lus dans `pack_draw_log` :
   * l'attendu de chaque ouverture y est déjà calculé (garanties et repli compris). Les
   * ouvertures à règle spéciale (premier pack, anti-doublon de saison) sont comptées à part.
   * Comptes de l'équipe exclus par défaut.
   */
  app.get('/admin/economy/drop-rates', guard, async (req, reply) => {
    const q = z
      .object({
        days: z.coerce.number().int().min(0).max(365).default(7),
        staff: z.enum(['0', '1']).default('0'),
      })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const since = q.data.days ? new Date(now().getTime() - q.data.days * 86_400_000) : new Date(0);
    const withStaff = q.data.staff === '1';
    const scope = sql`l.created_at >= ${since.toISOString()}::timestamptz
      and (${withStaff} or exists (select 1 from users u where u.id = l.user_id and u.role = 'player'))`;
    const { rows: packs } = await db.execute<{
      category: string;
      packs: number;
      ruled: number;
      versions: number;
      last: Date | null;
    }>(sql`
      select l.category, count(*) filter (where l.rule is null)::int as packs,
        count(*) filter (where l.rule is not null)::int as ruled,
        count(distinct l.odds_version)::int as versions, max(l.created_at) as last
      from pack_draw_log l where ${scope} group by 1 order by 2 desc
    `);
    const { rows: observed } = await db.execute<{
      category: string;
      rarity: Rarity;
      n: number;
    }>(sql`
      select l.category, r.value as rarity, count(*)::int as n
      from pack_draw_log l cross join jsonb_array_elements_text(l.result) r
      where ${scope} and l.rule is null group by 1, 2
    `);
    const { rows: expected } = await db.execute<{
      category: string;
      rarity: Rarity;
      n: number;
    }>(sql`
      select l.category, e.key as rarity, sum(e.value::float8)::float8 as n
      from pack_draw_log l cross join jsonb_each_text(l.expected) e
      where ${scope} and l.rule is null group by 1, 2
    `);
    const pick = (list: { category: string; rarity: Rarity; n: number }[], c: string) =>
      Object.fromEntries(list.filter((x) => x.category === c).map((x) => [x.rarity, Number(x.n)]));
    const inputs: DropRatesInput[] = packs.map((p) => ({
      category: p.category,
      packs: p.packs,
      ruled: p.ruled,
      versions: p.versions,
      observed: pick(observed, p.category),
      expected: pick(expected, p.category),
    }));
    const rule = (await settings.economy(null))['drops.alert'];
    const report = dropRatesReport(inputs, rule);
    return {
      days: q.data.days,
      withStaff,
      rule,
      generatedAt: now().toISOString(),
      lastDrawAt: packs.reduce<Date | null>(
        (a, p) => (p.last && (!a || p.last > a) ? p.last : a),
        null,
      ),
      ...report,
    };
  });

  app.get('/admin/economy/simulations', guard, async () => ({
    requests: await listJobRequests(db, ['sim-economy']),
  }));

  /** Duel (§23.5) : taux de victoire par famille, par coût et par carte, durée des parties. */
  app.get('/admin/duel/stats', guard, async (req, reply) => {
    const q = z
      .object({ days: z.coerce.number().int().min(1).max(365).default(30) })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const since = new Date(now().getTime() - q.data.days * 86_400_000);
    const units = sql`
      select d.id, s.side, (d.winner = s.side) as won, c.value as card
      from duels d
      cross join lateral (values (0), (1)) as s(side)
      cross join lateral jsonb_array_elements(d.decks -> s.side) as c(value)
      where d.status = 'over' and d.mode <> 'tutorial' and d.ended_at >= ${since}
    `;
    const { rows: totals } = await db.execute<{
      games: number;
      draws: number;
      avg_seconds: number | null;
      avg_turns: number | null;
    }>(sql`
      select count(*)::int as games, count(*) filter (where winner is null)::int as draws,
        avg(extract(epoch from (ended_at - created_at)))::float as avg_seconds,
        avg((select count(*) from duel_turns t where t.duel_id = d.id))::float as avg_turns
      from duels d where status = 'over' and mode <> 'tutorial' and ended_at >= ${since}
    `);
    const { rows: families } = await db.execute<{
      family: string;
      played: number;
      won: number;
    }>(sql`
      select card->>'family' as family, count(*)::int as played, count(*) filter (where won)::int as won
      from (${units}) u group by 1 order by 1
    `);
    const { rows: costs } = await db.execute<{ cost: number; played: number; won: number }>(sql`
      select (card->>'cost')::int as cost, count(*)::int as played, count(*) filter (where won)::int as won
      from (${units}) u group by 1 order by 1
    `);
    const { rows: cards } = await db.execute<{
      card_id: number;
      name: string;
      rarity: string;
      played: number;
      won: number;
    }>(sql`
      select (u.card->>'cardId')::int as card_id, g.name, u.card->>'rarity' as rarity,
             count(*)::int as played, count(*) filter (where u.won)::int as won
      from (${units}) u join cards c on c.id = (u.card->>'cardId')::int join games g on g.id = c.game_id
      group by 1, 2, 3 having count(*) >= 10 order by count(*) filter (where u.won)::float / count(*) desc limit 200
    `);
    const eco = await settings.economy(null);
    return {
      days: q.data.days,
      totals: totals[0],
      families,
      costs,
      cards,
      costOverrides: eco['duel.costOverrides'],
    };
  });

  app.post('/admin/duel/simulate', guard, async (req, reply) => {
    const b = z
      .object({
        games: z.number().int().min(1000).max(200_000).default(20_000),
        rules: z.record(z.string(), z.unknown()).optional(),
        suggestCosts: z.boolean().default(false),
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!b.success) return sendInvalid(reply, b.error);
    return { id: await requestJob(db, 'sim-duel', b.data, req.staff!.id, now()) };
  });
  app.get('/admin/duel/simulations', guard, async () => ({
    requests: await listJobRequests(db, ['sim-duel']),
  }));
};

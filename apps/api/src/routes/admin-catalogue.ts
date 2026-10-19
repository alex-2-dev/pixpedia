import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { RARITY_KEYS } from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';
import { nameMatches } from '../games';

const reason = z.string().trim().min(3).max(300);

/** Demandes de tâches pour le worker (`admin_job_requests`), partagées par plusieurs pages. */
export async function requestJob(
  db: Db,
  kind: 'job' | 'sim-economy' | 'sim-duel',
  params: Record<string, unknown>,
  adminId: number,
  now: Date,
) {
  const { rows } = await db.execute<{ id: number }>(sql`
    insert into admin_job_requests (kind, params, requested_by, requested_at)
    values (${kind}, ${JSON.stringify(params)}::jsonb, ${adminId}, ${now}) returning id
  `);
  return rows[0]!.id;
}

export async function listJobRequests(db: Db, kinds: string[], limit = 20) {
  const { rows } = await db.execute<{
    id: number;
    kind: string;
    params: Record<string, unknown>;
    by: string | null;
    requested_at: Date;
    started_at: Date | null;
    finished_at: Date | null;
    status: string;
    output: string | null;
  }>(sql`
    select r.id, r.kind, r.params, u.username as by, r.requested_at, r.started_at, r.finished_at,
           r.status, r.output
    from admin_job_requests r left join users u on u.id = r.requested_by
    where r.kind = any(${sql.param(kinds)}::text[])
    order by r.requested_at desc limit ${limit}
  `);
  return rows;
}

/**
 * Catalogue dans le dashboard : recherche de jeux (rareté, jeu connu, éditions, traduction),
 * fusion des remakes (`merge_override`), rareté minimale (`rarity_overrides`), historique des
 * imports IGDB et lancement d'un import. Les changements de fusion et de rareté prennent effet
 * au prochain calcul de série (la rareté est figée par série).
 */
export const adminCatalogueRoutes: FastifyPluginAsync<{ db: Db; now: () => Date }> = async (
  app,
  { db, now },
) => {
  const guard = { preHandler: requireAdmin };
  const log = (adminId: number, action: string, gameId: number, details: object) =>
    db.execute(sql`
      insert into moderation_log (admin_id, action, game_id, target_type, target_id, details, created_at)
      values (${adminId}, ${action}, ${gameId}, 'game', ${String(gameId)}, ${JSON.stringify(details)}::jsonb, ${now()})
    `);

  app.get('/admin/catalogue/games', guard, async (req, reply) => {
    const q = z
      .object({
        q: z.string().trim().max(80).default(''),
        id: z.coerce.number().int().positive().optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const where = q.data.id
      ? sql`g.id = ${q.data.id}`
      : q.data.q
        ? nameMatches(sql`g.name`, q.data.q)
        : sql`g.status = 'eligible'`;
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      select g.id, g.name, extract(year from g.first_release_date)::int as year, g.status, g.is_known,
             g.merge_override, g.edition_kind, g.edition_parent_id, p.name as parent,
             g.total_rating_count as votes, g.prestige_score,
             c.rarity, c.id as card_id, o.min_rarity,
             t.source as translation, t.needs_review
      from games g
      left join games p on p.id = g.edition_parent_id
      left join cards c on c.game_id = g.id and c.series_id = (select max(id) from series)
      left join rarity_overrides o on o.game_id = g.id
      left join game_translations t on t.game_id = g.id and t.lang = 'fr'
      where ${where}
      order by g.prestige_score desc nulls last, g.id limit 50 offset ${(q.data.page - 1) * 50}
    `);
    return { page: q.data.page, games: rows };
  });

  /** Fusion des éditions : `true` = carte à part (le remake n'est pas regroupé sous l'original). */
  app.put('/admin/catalogue/games/:id/merge', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z.object({ separate: z.boolean(), reason }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const { rowCount } = await db.execute(
      sql`update games set merge_override = ${b.data.separate} where id = ${p.data.id}`,
    );
    if (!rowCount) return reply.code(404).send({ error: 'game_not_found' });
    await log(req.staff!.id, 'catalogue_merge', p.data.id, b.data);
    return { ok: true, effect: 'next_series' };
  });

  /** Rareté minimale d'un jeu (`null` : retirée), appliquée au prochain calcul de série. */
  app.put('/admin/catalogue/games/:id/rarity', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z
      .object({ minRarity: z.enum(RARITY_KEYS).nullable(), reason })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const exists = await db.execute(sql`select 1 from games where id = ${p.data.id}`);
    if (!exists.rows.length) return reply.code(404).send({ error: 'game_not_found' });
    if (b.data.minRarity === null) {
      await db.execute(sql`delete from rarity_overrides where game_id = ${p.data.id}`);
    } else {
      await db.execute(sql`
        insert into rarity_overrides (game_id, min_rarity, reason)
        values (${p.data.id}, ${b.data.minRarity}, ${b.data.reason})
        on conflict (game_id) do update set min_rarity = excluded.min_rarity, reason = excluded.reason
      `);
    }
    await log(req.staff!.id, 'catalogue_rarity', p.data.id, b.data);
    return { ok: true, effect: 'next_series' };
  });

  /** Imports IGDB (sync_runs) et imports demandés depuis le dashboard. */
  app.get('/admin/catalogue/imports', guard, async () => {
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      select id, kind, started_at, finished_at, added, updated, excluded, quarantined, error
      from sync_runs order by started_at desc limit 30
    `);
    return { runs: rows, requests: await listJobRequests(db, ['job']) };
  });

  app.post('/admin/catalogue/import', guard, async (req) => ({
    id: await requestJob(db, 'job', { name: 'igdb-sync' }, req.staff!.id, now()),
  }));
};

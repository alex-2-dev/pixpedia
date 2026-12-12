import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { enqueueBotEvent, type Db, type Settings } from '@pixpedia/db';
import { averageOdds, dropStats, USER_ROLES, type Rarity, type SlotOdds } from '@pixpedia/shared';
import { closeOtherSessions } from '../auth/admin';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';
import { discordGroup, discordOf } from '../services/linked-accounts';

const reason = z.string().trim().min(3).max(300);
const idParams = z.object({ id: z.coerce.number().int().positive() });

/**
 * Joueurs (dashboard admin, partie B) : recherche (pseudo, email, Discord ID, Twitch ID), fiche
 * complète (comptes liés, monnaies et leur journal, ouvertures, échanges, sanctions,
 * connexions) et actions. Toute action a une raison et va au journal (`moderation_log`) ;
 * bannir, corriger un solde et changer un rôle redemandent un code de double authentification.
 */
export const adminPlayerRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = { preHandler: requireAdmin };
  const log = (adminId: number, action: string, userId: number, details: object) =>
    db.execute(sql`
      insert into moderation_log (admin_id, action, target_type, target_id, details, created_at)
      values (${adminId}, ${action}, 'user', ${String(userId)}, ${JSON.stringify(details)}::jsonb, ${now()})
    `);
  const exists = async (id: number) =>
    (await db.execute<{ id: number }>(sql`select id from users where id = ${id}`)).rows.length > 0;

  app.get('/admin/players', guard, async (req, reply) => {
    const q = z
      .object({
        q: z.string().trim().max(80).default(''),
        page: z.coerce.number().int().min(1).default(1),
        role: z.enum(USER_ROLES).optional(),
        banned: z.coerce.boolean().optional(),
      })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { q: term, page, role, banned } = q.data;
    const like = `%${term.toLowerCase().replace(/[%_\\]/g, '\\$&')}%`;
    const where = sql`
      (${term} = '' or lower(u.username) like ${like} or lower(u.email) like ${like}
        or exists (select 1 from discord_links l where l.user_id = u.id and l.discord_id = ${term})
        or exists (select 1 from twitch_links t where t.user_id = u.id and t.twitch_id = ${term}))
      ${role ? sql`and u.role = ${role}` : sql``}
      ${banned ? sql`and u.banned_at is not null` : sql``}
    `;
    const { rows } = await db.execute<{
      id: number;
      username: string;
      email: string;
      role: string;
      created_at: Date;
      last_active_at: Date | null;
      banned: boolean;
      discord: boolean;
      cards: number;
    }>(sql`
      select u.id, u.username, u.email, u.role, u.created_at, u.last_active_at,
             u.banned_at is not null as banned,
             exists (select 1 from discord_links l where l.user_id = u.id) as discord,
             (select count(*)::int from user_cards uc where uc.user_id = u.id) as cards
      from users u where ${where}
      order by u.created_at desc limit 50 offset ${(page - 1) * 50}
    `);
    const { rows: total } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users u where ${where}`,
    );
    return { page, total: total[0]!.n, players: rows };
  });

  /** Fiche complète d'un joueur. */
  app.get('/admin/players/:id', guard, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    const id = p.data.id;
    const { rows: u } = await db.execute<Record<string, unknown>>(sql`
      select id, username, email, role, country_code, created_at, last_active_at, email_verified_at,
             banned_at, ban_reason, sanctioned_at, beta_tester, shards, bound_shards, coins, packs_available,
             combat_packs, clan_packs, referral_packs, welcome_packs, invite_code
      from users where id = ${id}
    `);
    if (!u[0]) return reply.code(404).send({ error: 'player_not_found' });
    const link = await discordOf(db, id);
    const group = link ? await discordGroup(db, link.discordId) : null;
    const { rows: twitch } = await db.execute<{ twitch_id: string; username: string }>(
      sql`select twitch_id, username from twitch_links where user_id = ${id}`,
    );
    const { rows: collection } = await db.execute<{
      rarity: string;
      cards: number;
      copies: number;
    }>(sql`
      select c.rarity, count(distinct uc.card_id)::int as cards, sum(uc.quantity)::int as copies
      from user_cards uc join cards c on c.id = uc.card_id
      where uc.user_id = ${id} and uc.season_id is null group by c.rarity
    `);
    const { rows: openings } = await db.execute<{
      id: number;
      pack: string;
      opened_at: Date;
      cards: { rarity: string; finish: string }[];
    }>(sql`
      select o.id, t.code as pack, o.opened_at, o.cards from pack_openings o
      join pack_types t on t.id = o.pack_type_id
      where o.user_id = ${id} order by o.opened_at desc limit 30
    `);
    // Taux de drop par famille de packs, sur toutes ses ouvertures (cartes tirées, révélées ou non).
    const { rows: drawn } = await db.execute<{ category: string; rarity: Rarity; n: number }>(sql`
      select case when t.filter ? 'set' then 'shop' else t.code end as category,
             c->>'rarity' as rarity, count(*)::int as n
      from pack_openings o join pack_types t on t.id = o.pack_type_id,
           jsonb_array_elements(o.cards) c
      where o.user_id = ${id} group by 1, 2
    `);
    const { rows: standard } = await db.execute<{ odds: SlotOdds[] }>(
      sql`select odds from pack_types where code = 'standard'`,
    );
    const eco = await settings.economy(null);
    const classic = standard[0] ? averageOdds(standard[0].odds) : undefined;
    const drops = dropStats(drawn, {
      ...(classic ? { standard: classic, shop: classic } : {}),
      season: averageOdds([eco['seasonPack.odds']]),
      combat: averageOdds([eco.combatPack.odds]),
    });
    const { rows: trades } = await db.execute<{
      id: number;
      status: string;
      other: string | null;
      outgoing: boolean;
      created_at: Date;
      decided_at: Date | null;
    }>(sql`
      select t.id, t.status, o.username as other, t.from_user = ${id} as outgoing, t.created_at, t.decided_at
      from trades t join users o on o.id = case when t.from_user = ${id} then t.to_user else t.from_user end
      where t.from_user = ${id} or t.to_user = ${id} order by t.created_at desc limit 30
    `);
    const { rows: sanctions } = await db.execute<{
      action: string;
      admin: string | null;
      details: unknown;
      created_at: Date;
    }>(sql`
      select l.action, a.username as admin, l.details, l.created_at from moderation_log l
      left join users a on a.id = l.admin_id
      where l.action <> 'admin_request' and (
        (l.target_type = 'user' and l.target_id = ${String(id)})
        or l.details->>'userId' = ${String(id)}
        or l.details->'ids' @> ${JSON.stringify([id])}::jsonb
        or l.details->'userIds' @> ${JSON.stringify([id])}::jsonb)
      order by l.created_at desc, l.id desc limit 50
    `);
    const { rows: logins } = await db.execute<{
      method: string;
      ip_hash: string | null;
      user_agent: string | null;
      created_at: Date;
    }>(sql`
      select method, ip_hash, user_agent, created_at from login_events
      where user_id = ${id} order by created_at desc limit 30
    `);
    return {
      user: u[0],
      discord: group
        ? { id: group.account.discordId, username: group.account.username, members: group.members }
        : null,
      twitch: twitch[0] ?? null,
      collection,
      drops,
      openings: openings.map((o) => ({
        id: o.id,
        pack: o.pack,
        openedAt: o.opened_at,
        rarities: (o.cards ?? []).map((c) => c.rarity),
      })),
      trades,
      sanctions,
      logins,
    };
  });

  /** Journal des monnaies, paginé (50 par page). */
  app.get('/admin/players/:id/ledger', guard, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    const q = z.object({ page: z.coerce.number().int().min(1).default(1) }).safeParse(req.query);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!q.success) return sendInvalid(reply, q.error);
    const { rows } = await db.execute<{
      id: number;
      currency: string;
      delta: number;
      reason: string;
      ref_id: number | null;
      created_at: Date;
    }>(sql`
      select id, currency, delta, reason, ref_id, created_at from currency_ledger
      where user_id = ${p.data.id} order by created_at desc, id desc
      limit 50 offset ${(q.data.page - 1) * 50}
    `);
    const { rows: total } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from currency_ledger where user_id = ${p.data.id}`,
    );
    return { page: q.data.page, total: total[0]!.n, entries: rows };
  });

  app.post('/admin/players/:id/rename', guard, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    const b = z
      .object({
        username: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9_-]{3,20}$/),
        reason,
      })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const { rows: before } = await db.execute<{ username: string }>(
      sql`select username from users where id = ${p.data.id}`,
    );
    if (!before[0]) return reply.code(404).send({ error: 'player_not_found' });
    const taken = await db.execute(
      sql`select 1 from users where lower(username) = lower(${b.data.username}) and id <> ${p.data.id}`,
    );
    if (taken.rows.length) return reply.code(409).send({ error: 'username_taken' });
    await db.execute(sql`update users set username = ${b.data.username} where id = ${p.data.id}`);
    await log(req.staff!.id, 'player_rename', p.data.id, {
      from: before[0].username,
      to: b.data.username,
      reason: b.data.reason,
    });
    return { ok: true };
  });

  /** Bannir ou débannir **un** compte (la sanction d'un groupe passe par /admin/links/sanction). */
  for (const action of ['ban', 'unban'] as const) {
    app.post(`/admin/players/:id/${action}`, guard, async (req, reply) => {
      const p = idParams.safeParse(req.params);
      const b = z.object({ reason }).strict().safeParse(req.body);
      if (!p.success) return sendInvalid(reply, p.error);
      if (!b.success) return sendInvalid(reply, b.error);
      if (!(await exists(p.data.id))) return reply.code(404).send({ error: 'player_not_found' });
      if (p.data.id === req.staff!.id) return reply.code(409).send({ error: 'cannot_ban_self' });
      await db.transaction(async (tx) => {
        if (action === 'ban') {
          await tx.execute(sql`
            update users set banned_at = ${now()}, ban_reason = ${b.data.reason},
              sanctioned_at = coalesce(sanctioned_at, ${now()})
            where id = ${p.data.id}
          `);
          await tx.execute(sql`delete from sessions where user_id = ${p.data.id}`);
          await tx.execute(sql`delete from admin_sessions where user_id = ${p.data.id}`);
        } else {
          await tx.execute(
            sql`update users set banned_at = null, ban_reason = null where id = ${p.data.id}`,
          );
        }
        const link = await discordOf(tx, p.data.id);
        await enqueueBotEvent(
          tx,
          'sanction_applied',
          {
            userIds: [p.data.id],
            discordId: link?.discordId ?? null,
            reason: b.data.reason,
            lifted: action === 'unban',
          },
          now(),
        );
      });
      await log(req.staff!.id, `player_${action}`, p.data.id, { reason: b.data.reason });
      return { ok: true };
    });
  }

  /** Correction de solde : une ligne au journal des monnaies (`admin_correction`), jamais négatif. */
  app.post('/admin/players/:id/balance', guard, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    const b = z
      .object({
        currency: z.enum(['shards', 'bound_shards', 'coins']),
        delta: z
          .number()
          .int()
          .min(-1_000_000)
          .max(1_000_000)
          .refine((v) => v !== 0),
        reason,
      })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const column = { shards: sql`shards`, bound_shards: sql`bound_shards`, coins: sql`coins` }[
      b.data.currency
    ];
    const done = await db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ balance: number }>(sql`
        update users set ${column} = ${column} + ${b.data.delta}
        where id = ${p.data.id} and ${column} + ${b.data.delta} >= 0 returning ${column} as balance
      `);
      if (!rows[0]) return null;
      await tx.execute(sql`
        insert into currency_ledger (user_id, currency, delta, reason, created_at)
        values (${p.data.id}, ${b.data.currency}, ${b.data.delta}, 'admin_correction', ${now()})
      `);
      return rows[0].balance;
    });
    if (done === null) return reply.code(409).send({ error: 'balance_negative' });
    await log(req.staff!.id, 'player_balance', p.data.id, { ...b.data, balance: done });
    return { ok: true, balance: done };
  });

  /**
   * Bêta séparée (13/12) : testeur ou non. Copié chaque nuit vers la bêta, qui n'accepte que les
   * testeurs et les admins (`canEnterEnv`).
   */
  app.put('/admin/players/:id/beta-tester', guard, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    const b = z.object({ betaTester: z.boolean(), reason }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const { rows } = await db.execute<{ id: number }>(
      sql`update users set beta_tester = ${b.data.betaTester} where id = ${p.data.id} returning id`,
    );
    if (!rows[0]) return reply.code(404).send({ error: 'player_not_found' });
    await log(req.staff!.id, 'player_beta_tester', p.data.id, {
      betaTester: b.data.betaTester,
      reason: b.data.reason,
    });
    return { ok: true };
  });

  /** Rôle (admins seulement) : les sessions du dashboard du compte sont fermées. */
  app.put('/admin/players/:id/role', guard, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    const b = z
      .object({ role: z.enum(USER_ROLES), reason })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    if (p.data.id === req.staff!.id)
      return reply.code(409).send({ error: 'cannot_change_own_role' });
    const { rows } = await db.execute<{ role: string }>(
      sql`select role from users where id = ${p.data.id}`,
    );
    if (!rows[0]) return reply.code(404).send({ error: 'player_not_found' });
    await db.execute(sql`update users set role = ${b.data.role} where id = ${p.data.id}`);
    await closeOtherSessions(db, p.data.id, null);
    await log(req.staff!.id, 'player_role', p.data.id, {
      from: rows[0].role,
      to: b.data.role,
      reason: b.data.reason,
    });
    return { ok: true };
  });
};

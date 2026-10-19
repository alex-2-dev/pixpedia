import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BOT_WEBHOOK_MAX_ATTEMPTS, type Db, type Settings } from '@pixpedia/db';
import { requireAdmin } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  discordGroup,
  discordOf,
  liftGroupSanction,
  sanctionGroup,
  setPrimary,
  unlinkDiscord,
  unlinkTwitch,
} from '../services/linked-accounts';

type Exec = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

const log = (
  db: Exec,
  adminId: number,
  action: string,
  details: Record<string, unknown>,
  now: Date,
) =>
  db.execute(sql`
    insert into moderation_log (admin_id, action, details, created_at)
    values (${adminId}, ${action}, ${JSON.stringify(details)}::jsonb, ${now})
  `);

/**
 * Back-office « Discord et Twitch » (§25.3.1, temporaire en attendant le dashboard admin) :
 * recherche par pseudo, Discord ID ou Twitch ID, groupe d'un joueur, actions de modération
 * (délier de force, compte principal, délai levé, sanction du groupe) toutes journalisées dans
 * `moderation_log`, et état du bot (appels, erreurs, webhooks en attente, messages programmés).
 */
export const adminLinksRoutes: FastifyPluginAsync<{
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
  const reason = z.string().trim().min(3).max(300);

  app.get('/admin/links/search', guard, async (req, reply) => {
    const q = z.object({ q: z.string().trim().min(1).max(60) }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const term = q.data.q;
    const { rows } = await db.execute<{
      id: number;
      username: string;
      discord_id: string | null;
      discord_name: string | null;
      is_primary: boolean | null;
      twitch_id: string | null;
      twitch_name: string | null;
      banned: boolean;
    }>(sql`
      select u.id, u.username, l.discord_id, a.username as discord_name, l.is_primary,
             t.twitch_id, t.username as twitch_name, u.banned_at is not null as banned
      from users u
      left join discord_links l on l.user_id = u.id
      left join discord_accounts a on a.discord_id = l.discord_id
      left join twitch_links t on t.user_id = u.id
      where lower(u.username) like ${`%${term.toLowerCase().replace(/[%_\\]/g, '\\$&')}%`}
         or l.discord_id = ${term} or t.twitch_id = ${term}
         or lower(a.username) = ${term.toLowerCase()} or lower(t.username) = ${term.toLowerCase()}
      order by u.username limit 30
    `);
    return {
      users: rows.map((r) => ({
        id: r.id,
        username: r.username,
        discord: r.discord_id
          ? { id: r.discord_id, username: r.discord_name, isPrimary: r.is_primary }
          : null,
        twitch: r.twitch_id ? { id: r.twitch_id, username: r.twitch_name } : null,
        banned: r.banned,
      })),
    };
  });

  /** Fiche d'un joueur : groupe Discord, Twitch, délais, bannissement. */
  app.get('/admin/links/user/:userId', guard, async (req, reply) => {
    const p = z.object({ userId: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    const userId = p.data.userId;
    const { rows: u } = await db.execute<{
      username: string;
      banned_at: Date | null;
      ban_reason: string | null;
    }>(sql`select username, banned_at, ban_reason from users where id = ${userId}`);
    if (!u[0]) return reply.code(404).send({ error: 'player_not_found' });
    const link = await discordOf(db, userId);
    const group = link ? await discordGroup(db, link.discordId) : null;
    const { rows: twitch } = await db.execute<{
      twitch_id: string;
      username: string;
      linked_at: Date;
    }>(sql`select twitch_id, username, linked_at from twitch_links where user_id = ${userId}`);
    const { rows: cooldowns } = await db.execute<{
      id: number;
      provider: string;
      external_id: string;
      unlinked_at: Date;
      lifted_at: Date | null;
    }>(sql`
      select id, provider, external_id, unlinked_at, lifted_at from link_cooldowns
      where user_id = ${userId} order by unlinked_at desc limit 20
    `);
    return {
      user: {
        id: userId,
        username: u[0].username,
        bannedAt: u[0].banned_at,
        banReason: u[0].ban_reason,
      },
      discord: group
        ? {
            id: group.account.discordId,
            username: group.account.username,
            members: group.members,
            primaryChanges: group.account.primaryChanges,
          }
        : null,
      twitch: twitch[0] ? { id: twitch[0].twitch_id, username: twitch[0].username } : null,
      cooldowns: cooldowns.map((c) => ({
        id: c.id,
        provider: c.provider,
        externalId: c.external_id,
        unlinkedAt: c.unlinked_at,
        liftedAt: c.lifted_at,
      })),
    };
  });

  app.post('/admin/links/unlink', guard, async (req, reply) => {
    const b = z
      .object({
        userId: z.number().int().positive(),
        provider: z.enum(['discord', 'twitch']),
        reason,
      })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const t = now();
    const gone =
      b.data.provider === 'discord'
        ? await unlinkDiscord(db, b.data.userId, t)
        : await unlinkTwitch(db, b.data.userId, t);
    if (!gone) return reply.code(404).send({ error: 'link_not_found' });
    await log(db, req.user!.id, 'link_force_unlink', { ...b.data, externalId: gone }, t);
    return { ok: true };
  });

  app.post('/admin/links/primary', guard, async (req, reply) => {
    const b = z
      .object({ userId: z.number().int().positive(), reason })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const link = await discordOf(db, b.data.userId);
    if (!link) return reply.code(404).send({ error: 'link_not_found' });
    try {
      const r = await setPrimary(db, settings, link.discordId, b.data.userId, now(), {
        force: true,
      });
      await log(
        db,
        req.user!.id,
        'link_primary',
        { ...b.data, discordId: link.discordId, previous: r.previous },
        now(),
      );
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/admin/links/cooldowns/:id/lift', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z.object({ reason }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const t = now();
    const { rows } = await db.execute<{ user_id: number }>(sql`
      update link_cooldowns set lifted_at = ${t}, lifted_by = ${req.user!.id}
      where id = ${p.data.id} and lifted_at is null returning user_id
    `);
    if (!rows[0]) return reply.code(404).send({ error: 'cooldown_not_found' });
    await log(
      db,
      req.user!.id,
      'link_cooldown_lift',
      { id: p.data.id, userId: rows[0].user_id, reason: b.data.reason },
      t,
    );
    return { ok: true };
  });

  /** Sanction grave (tout le groupe) ou levée. Journalisée par le service. */
  app.post('/admin/links/sanction', guard, async (req, reply) => {
    const b = z
      .object({ userId: z.number().int().positive(), reason, lift: z.boolean().default(false) })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const ids = b.data.lift
      ? await liftGroupSanction(db, req.user!.id, b.data.userId, b.data.reason, now())
      : await sanctionGroup(db, req.user!.id, b.data.userId, b.data.reason, now());
    return { ok: true, userIds: ids };
  });

  /** État du bot : dernier appel, appels et erreurs récents, file de webhooks, messages programmés. */
  app.get('/admin/bot/status', guard, async () => {
    const t = now();
    const { rows: last } = await db.execute<{ created_at: Date }>(
      sql`select created_at from bot_commands_log where status < 400 order by id desc limit 1`,
    );
    const { rows: recent } = await db.execute<{
      route: string;
      discord_id: string | null;
      status: number;
      error: string | null;
      created_at: Date;
    }>(
      sql`select route, discord_id, status, error, created_at from bot_commands_log order by id desc limit 30`,
    );
    const { rows: queue } = await db.execute<{ pending: number; failed: number; sent: number }>(sql`
      select
        count(*) filter (where sent_at is null and attempts < ${BOT_WEBHOOK_MAX_ATTEMPTS})::int as pending,
        count(*) filter (where sent_at is null and attempts >= ${BOT_WEBHOOK_MAX_ATTEMPTS})::int as failed,
        count(*) filter (where sent_at > ${new Date(t.getTime() - 86_400_000)})::int as sent
      from bot_webhooks
    `);
    const { rows: errors } = await db.execute<{
      event: string;
      attempts: number;
      last_error: string;
      created_at: Date;
    }>(sql`
      select event, attempts, last_error, created_at from bot_webhooks
      where sent_at is null and last_error is not null order by id desc limit 10
    `);
    const { rows: scheduled } = await db.execute<{
      source: string;
      code: string;
      kind: string;
      title: string;
      body: string;
      at: Date;
    }>(sql`
      select 'season' as source, s.code, a.kind, a.title, a.body, a.scheduled_at as at
      from season_announcements a join seasons s on s.id = a.season_id
      where a.sent_at is null and a.scheduled_at > ${new Date(t.getTime() - 86_400_000)}
      union all
      select 'event', e.code, a.kind, e.name, a.text, a.at
      from event_announcements a join events e on e.id = a.event_id
      where a.sent_at is null and a.at > ${new Date(t.getTime() - 86_400_000)}
      order by at limit 30
    `);
    const lastAt = last[0]?.created_at ?? null;
    return {
      // En ligne : un appel réussi dans les 10 dernières minutes.
      online: !!lastAt && t.getTime() - new Date(lastAt).getTime() < 10 * 60_000,
      lastCallAt: lastAt,
      configured: {
        token: !!process.env.DISCORD_BOT_TOKEN_INTERNAL,
        webhookUrl: !!process.env.DISCORD_BOT_WEBHOOK_URL,
        renderer: !!process.env.RENDERER_URL,
      },
      queue: queue[0],
      webhookErrors: errors,
      recent,
      scheduled,
    };
  });
};

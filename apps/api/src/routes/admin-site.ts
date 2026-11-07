import { notifyFeedbackStatus } from '../services/feedback-discord';
import { randomInt } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  DAILY_METRICS,
  DAILY_TARGETS,
  computeDailyStats,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { addParisDays, parisDayKey, startOfParisDay } from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';

/** Réglage du site (`site_settings`), avec une valeur par défaut. */
export async function siteSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const { rows } = await db.execute<{ value: T }>(
    sql`select value from site_settings where key = ${key}`,
  );
  return rows[0]?.value ?? fallback;
}

export interface Maintenance {
  enabled: boolean;
  message: string;
  /** Fin d'affichage facultative (ISO) : passée cette date, le bandeau disparaît tout seul. */
  until?: string | null;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newInviteCode = () =>
  `PIX-${Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')}`;

const csvCell = (v: unknown) => {
  const s =
    v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Dashboard admin : bêta (codes, liste d'attente, plafond de comptes, retours), statistiques
 * (§26.12, `daily_stats`), configuration (maintenance, version) et journal complet (filtres,
 * export CSV). Plus deux routes publiques : liste d'attente et message de maintenance.
 */
export const adminSiteRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = { preHandler: requireAdmin };
  const setSetting = (key: string, value: unknown, adminId: number) =>
    db.execute(sql`
      insert into site_settings (key, value, updated_by, updated_at)
      values (${key}, ${JSON.stringify(value)}::jsonb, ${adminId}, ${now()})
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `);

  /* ---------- Public ---------- */

  /** Message de maintenance, affiché en bandeau par le jeu. */
  app.get('/site/notice', async () => {
    const m = await siteSetting<Maintenance>(db, 'maintenance', { enabled: false, message: '' });
    const expired = m.until ? new Date(m.until).getTime() <= now().getTime() : false;
    return { maintenance: m.enabled && !expired ? m.message : null };
  });

  /** Liste d'attente de la bêta (page d'inscription, sans code). Même réponse si déjà inscrit. */
  app.post(
    '/beta/waitlist',
    { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const b = z
        .object({
          email: z.string().trim().toLowerCase().pipe(z.email()).pipe(z.string().max(254)),
        })
        .strict()
        .safeParse(req.body);
      if (!b.success) return sendInvalid(reply, b.error);
      await db.execute(sql`
        insert into beta_waitlist (email, created_at) values (${b.data.email}, ${now()})
        on conflict do nothing
      `);
      return { ok: true };
    },
  );

  /* ---------- Bêta ---------- */

  app.get('/admin/beta/overview', guard, async () => {
    const { rows: invites } = await db.execute<Record<string, unknown>>(sql`
      select i.code, i.max_uses, i.uses, i.expires_at, i.note, i.created_at, c.username as created_by,
        coalesce((select array_agg(u.username order by u.created_at) from users u where u.invite_code = i.code), '{}') as used_by
      from invite_codes i left join users c on c.id = i.created_by
      order by i.created_at desc limit 200
    `);
    const { rows: waitlist } = await db.execute<Record<string, unknown>>(sql`
      select id, email, created_at, invite_code, invited_at from beta_waitlist order by created_at limit 500
    `);
    const { rows: count } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users`,
    );
    return {
      invites,
      waitlist,
      accounts: count[0]!.n,
      maxAccounts: await siteSetting<number | null>(db, 'beta.maxAccounts', null),
    };
  });

  /** Désactiver un code : il expire tout de suite (les comptes déjà créés le gardent). */
  app.post('/admin/beta/invites/:code/disable', guard, async (req, reply) => {
    const p = z.object({ code: z.string().max(40) }).safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    const { rowCount } = await db.execute(
      // Heure réelle (comme la vérification à l'inscription).
      sql`update invite_codes set expires_at = now() - interval '1 second' where code = ${p.data.code}`,
    );
    if (!rowCount) return reply.code(404).send({ error: 'invite_not_found' });
    return { ok: true };
  });

  /** Inviter quelqu'un de la liste d'attente : un code à usage unique, à lui transmettre. */
  app.post('/admin/beta/waitlist/:id/invite', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    const { rows } = await db.execute<{ email: string; invite_code: string | null }>(
      sql`select email, invite_code from beta_waitlist where id = ${p.data.id}`,
    );
    if (!rows[0]) return reply.code(404).send({ error: 'waitlist_not_found' });
    if (rows[0].invite_code) return { code: rows[0].invite_code };
    const code = newInviteCode();
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        insert into invite_codes (code, max_uses, note, created_by, created_at)
        values (${code}, 1, ${`Liste d'attente : ${rows[0]!.email}`}, ${req.staff!.id}, ${now()})
      `);
      await tx.execute(
        sql`update beta_waitlist set invite_code = ${code}, invited_at = ${now()} where id = ${p.data.id}`,
      );
    });
    return { code };
  });

  /** Plafond de comptes de la bêta (`null` = pas de plafond). */
  app.put('/admin/beta/max-accounts', guard, async (req, reply) => {
    const b = z
      .object({ maxAccounts: z.number().int().min(1).max(1_000_000).nullable() })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    await setSetting('beta.maxAccounts', b.data.maxAccounts, req.staff!.id);
    return { ok: true };
  });

  /** Statut d'un retour de testeur : nouveau, en cours, corrigé. */
  app.post('/admin/beta/feedback/:id/status', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z
      // « Doublon » passe par « Fusionner avec… » (il faut le retour gardé).
      .object({ status: z.enum(['new', 'in_progress', 'done', 'rejected']) })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const found = await db.transaction(async (tx) => {
      const { rowCount } = await tx.execute(
        sql`update feedback set status = ${b.data.status}, merged_into = null where id = ${p.data.id}`,
      );
      if (!rowCount) return false;
      // Retour du forum #bugs : tag du post et réponse dans le fil, par le bot.
      await notifyFeedbackStatus(tx, p.data.id, b.data.status, now());
      return true;
    });
    if (!found) return reply.code(404).send({ error: 'feedback_not_found' });
    return { ok: true };
  });

  /** « Fusionner avec… » : ce retour devient un doublon du retour gardé. */
  app.post('/admin/beta/feedback/:id/merge', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z.object({ into: z.number().int().positive() }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    if (p.data.id === b.data.into) return reply.code(400).send({ error: 'feedback_merge_self' });
    const result = await db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ id: number; status: string }>(sql`
        select id, status from feedback where id in (${p.data.id}, ${b.data.into}) for update
      `);
      const target = rows.find((r) => Number(r.id) === b.data.into);
      if (rows.length < 2 || !target) return 'feedback_not_found';
      if (target.status === 'duplicate') return 'feedback_merge_into_duplicate';
      await tx.execute(sql`
        update feedback set status = 'duplicate', merged_into = ${b.data.into} where id = ${p.data.id}
      `);
      // Les doublons de ce retour suivent le retour gardé.
      await tx.execute(sql`
        update feedback set merged_into = ${b.data.into} where merged_into = ${p.data.id}
      `);
      await notifyFeedbackStatus(tx, p.data.id, 'duplicate', now());
      return null;
    });
    if (result === 'feedback_not_found') return reply.code(404).send({ error: result });
    if (result) return reply.code(409).send({ error: result });
    return { ok: true };
  });

  /* ---------- Statistiques (§26.12) ---------- */

  app.get('/admin/stats/daily', guard, async (req, reply) => {
    const q = z
      .object({ days: z.coerce.number().int().min(7).max(365).default(30) })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const from = parisDayKey(addParisDays(startOfParisDay(now()), -q.data.days));
    const { rows } = await db.execute<{ day: string; metric: string; value: number | null }>(sql`
      select to_char(day, 'YYYY-MM-DD') as day, metric, value from daily_stats
      where day >= ${from}::date order by day
    `);
    return { days: q.data.days, metrics: DAILY_METRICS, targets: DAILY_TARGETS, points: rows };
  });

  /** Recalcul des indicateurs des `days` derniers jours (après un correctif, ou au démarrage). */
  app.post('/admin/config/stats-recompute', guard, async (req, reply) => {
    const b = z
      .object({ days: z.number().int().min(1).max(90).default(30) })
      .strict()
      .safeParse(req.body ?? {});
    if (!b.success) return sendInvalid(reply, b.error);
    const today = startOfParisDay(now());
    for (let i = b.data.days; i >= 1; i--) {
      await computeDailyStats(db, settings, parisDayKey(addParisDays(today, -i)), now());
    }
    return { ok: true, days: b.data.days };
  });

  /* ---------- Configuration ---------- */

  app.get('/admin/config/site', guard, async () => ({
    maintenance: await siteSetting<Maintenance>(db, 'maintenance', { enabled: false, message: '' }),
    version: {
      app: process.env.APP_VERSION ?? 'dev',
      node: process.version,
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    },
  }));

  app.put('/admin/config/maintenance', guard, async (req, reply) => {
    const b = z
      .object({
        enabled: z.boolean(),
        message: z.string().trim().max(300),
        until: z.string().datetime({ offset: true }).nullable().optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    if (b.data.enabled && !b.data.message)
      return reply.code(400).send({ error: 'maintenance_message_required' });
    await setSetting('maintenance', b.data, req.staff!.id);
    return { ok: true };
  });

  /* ---------- Journal complet ---------- */

  const logQuery = z.object({
    actor: z.string().trim().max(40).optional(),
    action: z.string().trim().max(60).optional(),
    target: z.string().trim().max(60).optional(),
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
  });
  const logWhere = (q: z.infer<typeof logQuery>) => sql`
    true
    ${q.actor ? sql`and lower(u.username) = lower(${q.actor})` : sql``}
    ${q.action ? sql`and l.action like ${`${q.action.replace(/[%_\\]/g, '\\$&')}%`}` : sql``}
    ${q.target ? sql`and (l.target_id = ${q.target} or l.details::text ilike ${`%${q.target.replace(/[%_\\]/g, '\\$&')}%`})` : sql``}
    ${q.from ? sql`and l.created_at >= ${q.from}::date` : sql``}
    ${q.to ? sql`and l.created_at < ${q.to}::date + 1` : sql``}
  `;
  const logRows = (q: z.infer<typeof logQuery>, limit: number, offset: number) =>
    db.execute<{
      id: number;
      created_at: Date;
      actor: string | null;
      actor_role: string | null;
      action: string;
      target_type: string | null;
      target_id: string | null;
      game: string | null;
      details: unknown;
    }>(sql`
      select l.id, l.created_at, u.username as actor, l.actor_role, l.action, l.target_type, l.target_id,
             g.name as game, l.details
      from moderation_log l left join users u on u.id = l.admin_id left join games g on g.id = l.game_id
      where ${logWhere(q)}
      order by l.created_at desc, l.id desc limit ${limit} offset ${offset}
    `);

  app.get('/admin/log/search', guard, async (req, reply) => {
    const q = logQuery.safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { rows } = await logRows(q.data, 100, (q.data.page - 1) * 100);
    const { rows: total } = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from moderation_log l left join users u on u.id = l.admin_id
      where ${logWhere(q.data)}
    `);
    return { page: q.data.page, total: total[0]!.n, entries: rows };
  });

  /** Export CSV du journal filtré (action sensible : code récent exigé). */
  app.get('/admin/log/export.csv', guard, async (req, reply) => {
    const q = logQuery.safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { rows } = await logRows(q.data, 50_000, 0);
    const head = ['date', 'auteur', 'rôle', 'action', 'cible', 'jeu', 'détails'];
    const lines = rows.map((r) =>
      [
        new Date(r.created_at).toISOString(),
        r.actor ?? 'automatique',
        r.actor_role,
        r.action,
        r.target_type ? `${r.target_type}:${r.target_id}` : '',
        r.game,
        r.details,
      ]
        .map(csvCell)
        .join(';'),
    );
    return reply
      .type('text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="journal-${parisDayKey(now())}.csv"`)
      .send(`${String.fromCharCode(0xfeff)}${[head.join(';'), ...lines].join('\r\n')}`);
  });
};

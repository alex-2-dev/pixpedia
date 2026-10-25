import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Mailer, Settings } from '@pixpedia/db';
import { PREREG_SOURCES, registerSchema } from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  confirmPreregistration,
  inviteWave,
  preregister,
  preregistrationStats,
  unsubscribePreregistration,
} from '../services/preregistration';

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v instanceof Date ? v.toISOString() : v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Pré-inscription (retours D1) : page publique `/preinscription` (email, pseudo réservé,
 * consentement, Discord en option), compteur et paliers, désinscription en un clic ; dans le
 * dashboard (page Bêta) : liste, statistiques par source, export CSV et invitations par vague.
 */
export const preregistrationRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  mailer: Mailer;
  publicUrl: string;
  now: () => Date;
}> = async (app, { db, settings, mailer, publicUrl, now }) => {
  app.post(
    '/preregistration',
    { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const b = z
        .object({
          email: registerSchema.shape.email,
          username: registerSchema.shape.username,
          consent: z.literal(true),
          source: z.string().max(20).optional(),
          referralCode: z.string().trim().max(12).optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!b.success) return sendInvalid(reply, b.error);
      try {
        await preregister(db, mailer, b.data, publicUrl, now());
        // Même réponse que l'email soit connu ou non.
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  app.post(
    '/preregistration/confirm',
    { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const b = z
        .object({ token: z.string().min(10).max(100) })
        .strict()
        .safeParse(req.body);
      if (!b.success) return sendInvalid(reply, b.error);
      try {
        const r = await confirmPreregistration(db, b.data.token, now());
        return { username: r.username };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  app.post(
    '/preregistration/unsubscribe',
    { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const b = z
        .object({ token: z.string().min(10).max(100) })
        .strict()
        .safeParse(req.body);
      if (!b.success) return sendInvalid(reply, b.error);
      return { deleted: await unsubscribePreregistration(db, b.data.token) };
    },
  );

  app.get('/preregistration/stats', async () => preregistrationStats(db, settings));

  /* ---------- Dashboard (page Bêta) ---------- */

  const listRows = (limit: number) =>
    db.execute<Record<string, unknown>>(sql`
      select p.id, p.email, p.username, p.source, p.created_at, p.confirmed_at, p.discord_username,
             p.invite_code, p.invited_at, u.username as account, p.rewarded_at
      from preregistrations p left join users u on u.id = p.user_id
      order by p.created_at desc limit ${limit}
    `);

  app.get('/admin/beta/preregistrations', { preHandler: requireAdmin }, async () => {
    const { rows } = await listRows(1000);
    const { rows: bySource } = await db.execute<{
      source: string;
      total: number;
      confirmed: number;
    }>(
      sql`
        select source, count(*)::int as total, count(confirmed_at)::int as confirmed
        from preregistrations group by source
      `,
    );
    const stats = await preregistrationStats(db, settings);
    return {
      ...stats,
      sources: PREREG_SOURCES.map((s) => ({
        source: s,
        total: bySource.find((r) => r.source === s)?.total ?? 0,
        confirmed: bySource.find((r) => r.source === s)?.confirmed ?? 0,
      })),
      list: rows,
    };
  });

  /** Export CSV (code récent exigé, comme les autres exports). */
  app.get(
    '/admin/beta/preregistrations/export.csv',
    { preHandler: requireAdmin },
    async (_req, reply) => {
      const { rows } = await listRows(100_000);
      const head = [
        'email',
        'pseudo',
        'source',
        'inscrit',
        'confirmé',
        'discord',
        'invité',
        'compte',
      ];
      const lines = rows.map((r) =>
        [
          r.email,
          r.username,
          r.source,
          r.created_at,
          r.confirmed_at,
          r.discord_username,
          r.invited_at,
          r.account,
        ]
          .map(csvCell)
          .join(';'),
      );
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="preinscriptions.csv"')
        .send(`${String.fromCharCode(0xfeff)}${[head.join(';'), ...lines].join('\r\n')}`);
    },
  );

  app.post(
    '/admin/beta/preregistrations/invite-wave',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const b = z
        .object({ count: z.number().int().min(1).max(500) })
        .strict()
        .safeParse(req.body);
      if (!b.success) return sendInvalid(reply, b.error);
      return inviteWave(db, mailer, (req.staff ?? req.user)!.id, b.data.count, publicUrl, now());
    },
  );
};

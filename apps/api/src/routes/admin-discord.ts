import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { enqueueBotEvent, type Db } from '@pixpedia/db';
import { requireAdmin } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  botControl,
  botHealth,
  type BotControlConfig,
  type SetupChange,
} from '../services/bot-control';

/**
 * Discord dans le dashboard admin : état du bot, création du serveur (`/setup-serveur` en
 * aperçu puis appliqué), annonces (rédiger, prévisualiser, programmer, publier) et
 * synchronisation des rôles. Le bot est piloté par son API de contrôle ; les annonces passent
 * par la file des webhooks signés (événement `announcement`, à son heure).
 */
export const adminDiscordRoutes: FastifyPluginAsync<{
  db: Db;
  bot: BotControlConfig;
  now: () => Date;
}> = async (app, { db, bot, now }) => {
  const guard = { preHandler: requireAdmin };
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError)
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    throw err;
  };

  app.get('/admin/discord/bot', guard, async () => botHealth(bot));

  /** `/setup-serveur` : aperçu (rien ne change) ou application, avec le résumé du bot. */
  app.post('/admin/discord/setup', guard, async (req, reply) => {
    const b = z
      .object({ mode: z.enum(['preview', 'apply']), prune: z.boolean().default(false) })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      const r = await botControl<{ changes: SetupChange[]; summary: string }>(
        bot,
        'POST',
        '/setup',
        b.data,
        60_000,
      );
      if (b.data.mode === 'apply') {
        await db.execute(sql`
          insert into moderation_log (admin_id, action, details, created_at)
          values (${req.staff!.id}, 'discord_setup', ${JSON.stringify({
            prune: b.data.prune,
            summary: r.summary,
            changed: r.changes.filter((c) => c.action !== 'keep').length,
          })}::jsonb, ${now()})
        `);
      }
      return r;
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Rôles d'un joueur (Discord ID) ou de tout le monde, recalculés par le bot. */
  app.post('/admin/discord/roles-sync', guard, async (req, reply) => {
    const b = z
      .object({
        discordId: z
          .string()
          .regex(/^\d{1,20}$/)
          .optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      return await botControl<{ synced: number }>(bot, 'POST', '/roles-sync', b.data, 60_000);
    } catch (err) {
      return fail(reply, err);
    }
  });

  const announcement = z
    .object({
      title: z.string().trim().min(3).max(120),
      body: z.string().trim().min(3).max(1800),
      /** Absent : tout de suite. */
      at: z.coerce.date().optional(),
    })
    .strict();

  app.get('/admin/discord/announcements', guard, async () => {
    const { rows } = await db.execute<{
      id: number;
      payload: { title: string; body: string; by: string };
      next_at: Date;
      sent_at: Date | null;
      attempts: number;
      last_error: string | null;
    }>(sql`
      select id, payload, next_at, sent_at, attempts, last_error from bot_webhooks
      where event = 'announcement' order by next_at desc limit 50
    `);
    return {
      announcements: rows.map((r) => ({
        id: Number(r.id),
        title: r.payload.title,
        body: r.payload.body,
        by: r.payload.by,
        at: r.next_at,
        sentAt: r.sent_at,
        error: r.last_error,
      })),
    };
  });

  app.post('/admin/discord/announcements', guard, async (req, reply) => {
    const b = announcement.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const t = now();
    if (b.data.at && b.data.at.getTime() > t.getTime() + 60 * 86_400_000) {
      return reply.code(400).send({ error: 'announcement_too_far' });
    }
    await enqueueBotEvent(
      db,
      'announcement',
      { channel: 'annonces', title: b.data.title, body: b.data.body, by: req.staff!.username },
      t,
      undefined,
      b.data.at,
    );
    return { ok: true };
  });

  /** Retirer une annonce programmée (pas encore partie). */
  app.post('/admin/discord/announcements/:id/cancel', guard, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    const { rowCount } = await db.execute(sql`
      delete from bot_webhooks where id = ${p.data.id} and event = 'announcement' and sent_at is null
    `);
    if (!rowCount) return reply.code(404).send({ error: 'announcement_not_found' });
    return { ok: true };
  });
};

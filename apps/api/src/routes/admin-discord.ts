import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { enqueueBotEvent, type Db } from '@pixpedia/db';
import {
  announcementHash,
  announcementSchema,
  serverRulesSchema,
  type Announcement,
} from '@pixpedia/shared';
import { currentRules } from '../services/discord-rules';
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

  /**
   * Historique des salons de retours (31/10) : le bot renvoie les anciens posts et messages de
   * #bugs, #suggestions, #bêta-retours et #bêta-bugs (rejouable, sans doublon).
   */
  app.post('/admin/discord/feedback-backfill', guard, async (req, reply) => {
    try {
      const r = await botControl<{ feedback: number; messages: number; channels: string[] }>(
        bot,
        'POST',
        '/feedback-backfill',
        {},
        300_000,
      );
      // Résultat journalisé (en plus de la ligne de la requête admin).
      await db.execute(sql`
        insert into moderation_log (admin_id, action, details, created_at)
        values (${req.staff!.id}, 'discord_feedback_backfill', ${JSON.stringify(r)}::jsonb, ${now()})
      `);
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

  const announcement = announcementSchema.and(
    /** Absent : tout de suite. */
    z.object({ at: z.coerce.date().optional() }),
  );

  // Brouillons d'annonces (01/11) : préparés à l'avance, chargés dans l'éditeur pour le test.
  const draftBody = announcementSchema.and(
    z.object({ flags: z.array(z.string().max(60)).max(20).default([]) }),
  );
  app.get('/admin/discord/announcements/drafts', guard, async () => {
    const { rows } = await db.execute<{
      id: number;
      title: string;
      body: string;
      image_url: string | null;
      button: { label: string; url: string } | null;
      mention: boolean;
      everyone: boolean;
      flags: string[];
      updated_by: string | null;
      updated_at: Date;
    }>(sql`select * from announcement_drafts order by id`);
    return {
      drafts: rows.map((r) => ({
        id: r.id,
        title: r.title,
        body: r.body,
        imageUrl: r.image_url,
        button: r.button,
        mention: r.mention,
        everyone: r.everyone,
        flags: r.flags,
        updatedBy: r.updated_by,
        updatedAt: r.updated_at,
      })),
    };
  });
  app.post('/admin/discord/announcements/drafts', guard, async (req, reply) => {
    const b = draftBody.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const d = b.data;
    const { rows } = await db.execute<{ id: number }>(sql`
      insert into announcement_drafts (title, body, image_url, button, mention, everyone, flags, updated_by)
      values (${d.title}, ${d.body}, ${d.imageUrl}, ${d.button ? JSON.stringify(d.button) : null}::jsonb,
        ${d.mention}, ${d.everyone}, ${sql.param(d.flags)}::text[], ${req.staff!.username})
      returning id
    `);
    return { id: Number(rows[0]!.id) };
  });
  app.put('/admin/discord/announcements/drafts/:id', guard, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const b = draftBody.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    if (!Number.isInteger(id)) return reply.code(404).send({ error: 'draft_not_found' });
    const d = b.data;
    const { rows } = await db.execute(sql`
      update announcement_drafts set title = ${d.title}, body = ${d.body}, image_url = ${d.imageUrl},
        button = ${d.button ? JSON.stringify(d.button) : null}::jsonb, mention = ${d.mention},
        everyone = ${d.everyone}, flags = ${sql.param(d.flags)}::text[],
        updated_by = ${req.staff!.username}, updated_at = now()
      where id = ${id} returning id
    `);
    if (!rows.length) return reply.code(404).send({ error: 'draft_not_found' });
    return { id };
  });
  app.delete('/admin/discord/announcements/drafts/:id', guard, async (req) => {
    const id = Number((req.params as { id: string }).id);
    await db.execute(sql`delete from announcement_drafts where id = ${id}`);
    return { ok: true };
  });

  app.get('/admin/discord/announcements', guard, async () => {
    const { rows } = await db.execute<{
      id: number;
      payload: Announcement & { by: string; test?: boolean };
      next_at: Date;
      sent_at: Date | null;
      attempts: number;
      last_error: string | null;
    }>(sql`
      select id, payload, next_at, sent_at, attempts, last_error from bot_webhooks
      where event = 'announcement' order by next_at desc limit 50
    `);
    const { rows: tests } = await db.execute<{ hash: string; tested_by: string; tested_at: Date }>(
      sql`select hash, tested_by, tested_at from announcement_tests order by tested_at desc limit 100`,
    );
    return {
      announcements: rows.map((r) => ({
        id: Number(r.id),
        title: r.payload.title,
        body: r.payload.body,
        by: r.payload.by,
        test: !!r.payload.test,
        at: r.next_at,
        sentAt: r.sent_at,
        error: r.last_error,
      })),
      tests: tests.map((t) => ({ hash: t.hash, by: t.tested_by, at: t.tested_at })),
    };
  });

  /**
   * Test d'une annonce (25/10) : même rendu, dans #staff-annonces-test (Staff seulement), bandeau
   * « 🧪 TEST — non publié », mention simulée. Enregistre l'empreinte de cette version.
   */
  app.post('/admin/discord/announcements/test', guard, async (req, reply) => {
    const b = announcementSchema.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const hash = announcementHash(b.data);
    await db.transaction(async (tx) => {
      await enqueueBotEvent(
        tx,
        'announcement',
        { ...b.data, channel: 'staff-annonces-test', test: true, by: req.staff!.username },
        now(),
      );
      await tx.execute(sql`
        insert into announcement_tests (hash, tested_by, tested_at)
        values (${hash}, ${req.staff!.username}, ${now().toISOString()}::timestamptz)
        on conflict (hash) do update set tested_by = excluded.tested_by, tested_at = excluded.tested_at
      `);
    });
    return { ok: true, hash };
  });

  /** Publier ou programmer : seulement une version déjà envoyée en test (refus côté serveur). */
  app.post('/admin/discord/announcements', guard, async (req, reply) => {
    const b = announcement.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const { at, ...a } = b.data;
    const t = now();
    if (at && at.getTime() > t.getTime() + 60 * 86_400_000) {
      return reply.code(400).send({ error: 'announcement_too_far' });
    }
    const { rows } = await db.execute(
      sql`select 1 from announcement_tests where hash = ${announcementHash(a)}`,
    );
    if (!rows.length) return reply.code(409).send({ error: 'announcement_test_required' });
    await enqueueBotEvent(
      db,
      'announcement',
      { ...a, channel: 'annonces', by: req.staff!.username },
      t,
      undefined,
      at,
    );
    return { ok: true };
  });

  /** Règles du serveur (25/10) : version en cours et historique. */
  app.get('/admin/discord/rules', guard, async () => ({
    current: await currentRules(db),
    versions: (
      await db.execute<{ id: number; created_at: Date; by: string | null }>(sql`
        select r.id, r.created_at, u.username as by from discord_rules r
        left join users u on u.id = r.created_by order by r.id desc limit 30
      `)
    ).rows,
  }));

  /** Nouvelle version des règles (journalisée) ; « Appliquer sur le serveur » = /setup-serveur. */
  app.put('/admin/discord/rules', guard, async (req, reply) => {
    const b = serverRulesSchema.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const { rows } = await db.execute<{ id: number }>(sql`
      insert into discord_rules (fr, en, created_by)
      values (${sql.param(b.data.fr)}::text[], ${sql.param(b.data.en)}::text[], ${req.user!.id})
      returning id
    `);
    return { version: rows[0]!.id };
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

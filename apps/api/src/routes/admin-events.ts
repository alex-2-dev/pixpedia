import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eventArtworks, type Db, type Settings } from '@pixpedia/db';
import {
  cancelMatch,
  confirmResult,
  correctResult,
  enterResult,
  eventDashboard,
} from '../services/events';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import {
  EVENT_ANNOUNCEMENT_KINDS,
  EVENT_TYPES,
  eventConfigSchema,
  eventExportSchema,
} from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  approveEvent,
  createEvent,
  deleteEvent,
  eventDetail,
  eventTimeline,
  exportEvent,
  importEvent,
  replaceAnnouncements,
  replaceCollections,
  replaceMatches,
  setEventStatus,
  updateEvent,
  upsertMatch,
} from '../services/event-planner';

const iso = z.coerce.date();
const matchSchema = z
  .object({
    phase: z.string().min(1).max(40),
    startsAt: iso,
    teamA: z.string().min(1).max(60),
    teamB: z.string().min(1).max(60),
    outsider: z.enum(['a', 'b']).nullable(),
  })
  .strict();

/**
 * Planificateur d'événements du back-office (lot 7, §18.10). Admins seulement, même lot
 * fermé : on prépare les événements avant de les ouvrir.
 */
export const adminEventRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = requireAdmin;
  const code = (req: FastifyRequest) => (req.params as { code: string }).code;
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>) => {
    try {
      return (await fn()) ?? { ok: true };
    } catch (err) {
      if (err instanceof ApiError) {
        return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
      }
      throw err;
    }
  };
  const admin = (req: FastifyRequest) => req.user!.id;

  app.get('/admin/events', { preHandler: guard }, async () => eventTimeline(db, now()));

  app.post('/admin/events', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({
        code: z.string().regex(/^[A-Za-z0-9-]{2,24}$/),
        name: z.string().min(1).max(80),
        type: z.enum(EVENT_TYPES),
        startsAt: iso,
        endsAt: iso,
      })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, async () => {
      const e = await createEvent(db, admin(req), body.data, now());
      reply.code(201);
      return { code: e.code };
    });
  });

  app.get('/admin/events/:code', { preHandler: guard }, async (req, reply) =>
    run(reply, () => eventDetail(db, code(req), now())),
  );

  app.patch('/admin/events/:code', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(80).optional(),
        description: z.string().max(600).optional(),
        startsAt: iso.optional(),
        endsAt: iso.optional(),
        rewardsAt: iso.optional(),
        config: eventConfigSchema.optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () => updateEvent(db, admin(req), code(req), body.data, now()));
  });

  app.delete('/admin/events/:code', { preHandler: guard }, async (req, reply) =>
    run(reply, () => deleteEvent(db, admin(req), code(req))),
  );

  app.put('/admin/events/:code/matches', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ matches: z.array(matchSchema).max(200) })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () => replaceMatches(db, admin(req), code(req), body.data.matches, now()));
  });

  app.post('/admin/events/:code/matches', { preHandler: guard }, async (req, reply) => {
    const body = matchSchema.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () => upsertMatch(db, admin(req), code(req), null, body.data, now()));
  });

  app.put('/admin/events/:code/matches/:id', { preHandler: guard }, async (req, reply) => {
    const id = z.coerce
      .number()
      .int()
      .positive()
      .safeParse((req.params as { id: string }).id);
    const body = matchSchema.safeParse(req.body);
    if (!id.success) return sendInvalid(reply, id.error);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () => upsertMatch(db, admin(req), code(req), id.data, body.data, now()));
  });

  app.put('/admin/events/:code/collections', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({
        collections: z
          .array(
            z
              .object({
                name: z.string().min(1).max(60),
                cards: z
                  .array(
                    z
                      .object({
                        name: z.string().min(1).max(60),
                        artworkRef: z.string().max(200).nullable(),
                      })
                      .strict(),
                  )
                  .max(40),
              })
              .strict(),
          )
          .max(12),
      })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () =>
      replaceCollections(db, admin(req), code(req), body.data.collections, now()),
    );
  });

  app.put('/admin/events/:code/announcements', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({
        announcements: z
          .array(
            z
              .object({
                kind: z.enum(EVENT_ANNOUNCEMENT_KINDS),
                at: iso,
                text: z.string().min(1).max(500),
              })
              .strict(),
          )
          .max(20),
      })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () =>
      replaceAnnouncements(db, admin(req), code(req), body.data.announcements),
    );
  });

  app.post('/admin/events/:code/approve', { preHandler: guard }, async (req, reply) =>
    run(reply, () => approveEvent(db, admin(req), code(req), now())),
  );

  app.post('/admin/events/:code/status', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ to: z.enum(['scheduled', 'draft']) })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () => setEventStatus(db, admin(req), code(req), body.data.to, now()));
  });

  app.get('/admin/events/:code/export', { preHandler: guard }, async (req, reply) =>
    run(reply, () => exportEvent(db, code(req), now())),
  );

  app.post(
    '/admin/events/import',
    { preHandler: guard, bodyLimit: 2 * 1024 * 1024 },
    async (req, reply) => {
      const body = z
        .object({
          data: eventExportSchema,
          code: z
            .string()
            .regex(/^[A-Za-z0-9-]{2,24}$/)
            .optional(),
          startsAt: iso.optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      return run(reply, async () => {
        reply.code(201);
        return importEvent(db, admin(req), body.data.data, body.data, now());
      });
    },
  );

  /** Visuel maison (carte d'équipe, cosmétique) : ré-encodé en WebP 300 × 420, sans métadonnées. */
  app.post(
    '/admin/events/artworks',
    { preHandler: guard, bodyLimit: 8 * 1024 * 1024 },
    async (req, reply) => {
      const body = z
        .object({ image: z.string().max(8 * 1024 * 1024) })
        .strict()
        .safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      return run(reply, async () => {
        const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(
          body.data.image,
        );
        if (!m) throw new ApiError(400, 'avatar_invalid');
        let image: Buffer;
        try {
          image = await sharp(Buffer.from(m[2]!, 'base64'), { limitInputPixels: 40_000_000 })
            .resize(300, 420, { fit: 'cover', kernel: 'nearest' })
            .webp({ quality: 90 })
            .toBuffer();
        } catch {
          throw new ApiError(400, 'avatar_invalid');
        }
        const [row] = await db
          .insert(eventArtworks)
          .values({ image, uploadedBy: admin(req) })
          .returning({ id: eventArtworks.id });
        reply.code(201);
        return { ref: `/event-art/${row!.id}` };
      });
    },
  );

  /** Visuels des événements : publics (cartes d'équipe affichées aux joueurs). */
  app.get('/event-art/:id', async (req, reply) => {
    const id = z.coerce
      .number()
      .int()
      .positive()
      .safeParse((req.params as { id: string }).id);
    if (!id.success) return sendInvalid(reply, id.error);
    const [row] = await db.select().from(eventArtworks).where(eq(eventArtworks.id, id.data));
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return reply
      .type('image/webp')
      .header('cache-control', 'public, max-age=604800, immutable')
      .header('x-content-type-options', 'nosniff')
      .send(row.image);
  });

  /** Résultats (§18.10) : saisie, confirmation par un autre admin, correction, annulation. */
  const matchParams = z.object({ code: z.string(), id: z.coerce.number().int().positive() });
  app.post('/admin/events/:code/matches/:id/result', { preHandler: guard }, async (req, reply) => {
    const p = matchParams.safeParse(req.params);
    const body = z
      .object({ winner: z.enum(['a', 'b']) })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () =>
      enterResult(db, admin(req), p.data.code, p.data.id, body.data.winner, now()),
    );
  });
  app.post('/admin/events/:code/matches/:id/confirm', { preHandler: guard }, async (req, reply) => {
    const p = matchParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return run(reply, () => confirmResult(db, settings, admin(req), p.data.code, p.data.id, now()));
  });
  app.post('/admin/events/:code/matches/:id/correct', { preHandler: guard }, async (req, reply) => {
    const p = matchParams.safeParse(req.params);
    const body = z
      .object({ winner: z.enum(['a', 'b']) })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    return run(reply, () =>
      correctResult(db, settings, admin(req), p.data.code, p.data.id, body.data.winner, now()),
    );
  });
  app.post('/admin/events/:code/matches/:id/cancel', { preHandler: guard }, async (req, reply) => {
    const p = matchParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return run(reply, () => cancelMatch(db, admin(req), p.data.code, p.data.id, now()));
  });
  app.get('/admin/events/:code/dashboard', { preHandler: guard }, async (req, reply) =>
    run(reply, () => eventDashboard(db, code(req))),
  );
};

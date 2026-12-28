import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { eventPage, listEvents, predict } from '../services/events';
import { eventPackSlots, openEventPack } from '../services/event-pack';
import { randomInt } from 'node:crypto';
import { requireFlag } from './settings';

const codeParams = z.object({ code: z.string().regex(/^[A-Za-z0-9-]{2,24}$/) });

/** Événements côté joueurs (lot 7, `FEATURE_EVENTS`, §18). */
export const eventRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_EVENTS')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };

  /** `pack` : pack du jour du joueur pour les événements en cours qui en offrent un. */
  app.get('/events', { preHandler: guard }, async (req) => {
    const list = await listEvents(db);
    const slots = await eventPackSlots(db, req.user!.id, now());
    return {
      ...list,
      current: list.current.map((e) => ({
        ...e,
        pack: slots.find((s) => s.event.code === e.code)?.slot ?? null,
      })),
    };
  });

  app.get('/events/:code', { preHandler: guard }, async (req, reply) => {
    const p = codeParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    try {
      return await eventPage(db, req.user!.id, p.data.code, req.user!.role === 'admin', now());
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post(
    '/events/:code/predictions',
    { preHandler: guard, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const p = codeParams.safeParse(req.params);
      const body = z
        .object({ matchId: z.number().int().positive(), pick: z.enum(['a', 'b']) })
        .strict()
        .safeParse(req.body);
      if (!p.success) return sendInvalid(reply, p.error);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        await predict(db, req.user!.id, p.data.code, body.data.matchId, body.data.pick, now());
        return { ok: true };
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /** Pack thématique du jour : même ouverture et même révélation que les autres packs. */
  app.post(
    '/events/:code/pack',
    { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const p = codeParams.safeParse(req.params);
      const body = z.object({ idempotencyKey: z.uuid() }).strict().safeParse(req.body);
      if (!p.success) return sendInvalid(reply, p.error);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        const r = await openEventPack(
          { db, randomInt, now },
          req.user!.id,
          p.data.code,
          body.data.idempotencyKey,
        );
        // Règle anti-fuite : ni rareté ni finition avant la révélation, seulement le nombre.
        return { openingId: r.openingId, total: r.cards.length, revealedCount: r.revealedCount };
      } catch (err) {
        return fail(reply, err);
      }
    },
  );
};

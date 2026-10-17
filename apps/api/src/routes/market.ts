import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { RARITY_KEYS } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { tradeableOf } from '../services/trades';
import {
  browse,
  buyListing,
  cancelListing,
  cardMarket,
  createListing,
  myListings,
} from '../services/market';
import { requireFlag } from './settings';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Marché en coins (`FEATURE_MARKET`, §17.5) : fermé aux joueurs, ouvert aux admins pour tester. */
export const marketRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_MARKET')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };

  app.get('/market', { preHandler: guard }, async (req, reply) => {
    const q = z
      .object({
        search: z.string().max(80).optional(),
        rarity: z.enum(RARITY_KEYS).optional(),
        cardId: z.coerce.number().int().positive().optional(),
        sort: z.enum(['recent', 'price', 'priceDesc', 'rarity']).default('recent'),
        page: z.coerce.number().int().min(1).default(1),
      })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    return browse(db, settings, req.user!.id, q.data, now());
  });

  app.get('/market/mine', { preHandler: guard }, async (req) =>
    myListings(db, settings, req.user!.id, now()),
  );

  /** Mes doublons qu'on peut mettre en vente (mêmes règles que les échanges). */
  app.get('/market/sellable', { preHandler: guard }, async (req) => ({
    cards: await tradeableOf(db, req.user!.id, req.user!.id),
  }));

  app.get('/market/card/:id', { preHandler: guard }, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return cardMarket(db, p.data.id);
  });

  app.post(
    '/market/listings',
    { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = z
        .object({ copyId: z.number().int().positive(), price: z.number().int().positive() })
        .strict()
        .safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return reply
          .code(201)
          .send(await createListing(db, settings, req.user!.id, body.data, now()));
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  app.delete('/market/listings/:id', { preHandler: guard }, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    try {
      await cancelListing(db, req.user!.id, p.data.id, now());
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post(
    '/market/listings/:id/buy',
    { preHandler: guard, config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const p = idParams.safeParse(req.params);
      if (!p.success) return sendInvalid(reply, p.error);
      try {
        return await buyListing(db, settings, req.user!.id, p.data.id, now());
      } catch (err) {
        return fail(reply, err);
      }
    },
  );
};

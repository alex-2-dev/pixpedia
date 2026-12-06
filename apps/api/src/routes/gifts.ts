import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { SESSION_COOKIE } from '../auth/sessions';
import { ApiError, sendInvalid } from '../errors';
import { listGifts, sendGift } from '../services/gifts';
import { requireFlag } from './settings';

/** Dons de cartes (`FEATURE_GIFTS`, 06/12), sous `FEATURE_TRADES`. */
export const giftRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [
    requireUser,
    requireFlag(settings, 'FEATURE_TRADES'),
    requireFlag(settings, 'FEATURE_GIFTS'),
  ];

  app.get('/gifts', { preHandler: guard }, async (req) =>
    listGifts(db, settings, req.user!.id, now()),
  );

  app.post(
    '/gifts',
    { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          to: z.string().min(1).max(40),
          give: z.array(z.number().int().positive()).min(1).max(10),
          // Deuxième appel d'une confirmation renforcée : jeton reçu au premier, pseudo retapé.
          confirm: z.string().max(200).optional(),
          username: z.string().max(40).optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      const { confirm, username, ...input } = parsed.data;
      try {
        return reply.code(201).send(
          await sendGift(db, settings, req.user!.id, input, now(), {
            session: req.cookies[SESSION_COOKIE]!,
            token: confirm,
            username,
          }),
        );
      } catch (err) {
        if (err instanceof ApiError) {
          return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
        }
        throw err;
      }
    },
  );
};

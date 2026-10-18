import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { requireAdmin, requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  attachReferral,
  referralPage,
  referralsToReview,
  reviewReferral,
} from '../services/referral';
import { requireFlag } from './settings';

/** Parrainage (lot 8, `FEATURE_REFERRAL`, §22). */
export const referralRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_REFERRAL')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError)
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    throw err;
  };

  app.get('/referral', { preHandler: guard }, async (req) =>
    referralPage(db, settings, req.user!.id, now()),
  );

  /** Choisir son parrain dans les 7 jours qui suivent l'inscription. */
  app.post(
    '/referral',
    { preHandler: guard, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = z
        .object({ code: z.string().min(1).max(12) })
        .strict()
        .safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await attachReferral(db, settings, req.user!.id, body.data.code, now());
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  app.get('/admin/referrals', { preHandler: requireAdmin }, async () => ({
    review: await referralsToReview(db),
  }));
  app.post('/admin/referrals/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z.object({ approve: z.boolean() }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      await reviewReferral(db, req.user!.id, p.data.id, body.data.approve);
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });
};

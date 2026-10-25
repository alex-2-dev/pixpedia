import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { ApiError, sendInvalid } from '../errors';
import { helpContext, helpFeedback, searchHelpLogged } from '../services/help';

/** « Demande à Pix » (25/10) : ouvert à tous, même hors connexion ; débit limité. */
export const helpRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  const page = z.string().max(120).regex(/^\//).optional();

  app.get('/help/search', limit, async (req, reply) => {
    const q = z.object({ q: z.string().trim().min(1).max(200), page }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    return searchHelpLogged(db, q.data.q, q.data.page ?? null, req.user?.id ?? null);
  });

  app.get('/help/context', limit, async (req, reply) => {
    const q = z.object({ page: page.default('/') }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    return helpContext(db, q.data.page);
  });

  app.post('/help/feedback', limit, async (req, reply) => {
    const b = z
      .object({ queryId: z.number().int().positive(), helpful: z.boolean() })
      .strict()
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      await helpFeedback(db, b.data.queryId, b.data.helpful, req.user?.id ?? null);
      return { ok: true };
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });
};

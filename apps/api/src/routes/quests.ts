import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { ApiError, sendInvalid } from '../errors';
import { requireUser } from '../auth/plugin';
import { claimQuest, questsView } from '../services/quests';

/** Quêtes et niveau de compte (retours D3, D4). */
export const questRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  app.get('/quests', { preHandler: requireUser }, async (req) =>
    questsView(db, settings, req.user!.id, now()),
  );

  app.post(
    '/quests/claim',
    { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const b = z
        .object({ kind: z.enum(['account', 'season']), code: z.string().min(1).max(40) })
        .strict()
        .safeParse(req.body);
      if (!b.success) return sendInvalid(reply, b.error);
      try {
        const reward = await claimQuest(
          db,
          settings,
          req.user!.id,
          b.data.kind,
          b.data.code,
          now(),
        );
        return { reward, ...(await questsView(db, settings, req.user!.id, now())) };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );
};

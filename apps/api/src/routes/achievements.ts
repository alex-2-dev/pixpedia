import type { FastifyPluginAsync } from 'fastify';
import type { Db, Settings } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { achievementsOf } from '../services/achievements';
import { requireFlag } from './settings';

/** Succès (lot 6, `FEATURE_TRADES`, §5.8). */
export const achievementRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  app.get(
    '/achievements',
    { preHandler: [requireUser, requireFlag(settings, 'FEATURE_TRADES')] },
    async (req) => achievementsOf(db, settings, req.user!.id, now()),
  );
};

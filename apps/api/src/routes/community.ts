import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { profileUpdateSchema } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { missingFrom, myProfile, publicProfile, updateProfile } from '../services/community';
import { requireFlag } from './settings';

const usernameParams = z.object({ username: z.string().min(1).max(40) });

/** Communauté (lot 5, `FEATURE_COMMUNITY`, spec §25) : profils publics. */
export const communityRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_COMMUNITY')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };

  app.get('/me/profile', { preHandler: guard }, async (req) => myProfile(db, req.user!.id));

  app.put('/me/profile', { preHandler: guard }, async (req, reply) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    try {
      return await updateProfile(db, req.user!.id, parsed.data, now());
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.get('/profiles/:username', { preHandler: guard }, async (req, reply) => {
    const parsed = usernameParams.safeParse(req.params);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    try {
      return await publicProfile(db, settings, req.user!.id, parsed.data.username, now());
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** « Il a N cartes qui te manquent » : la liste (60 au plus, les plus rares d'abord). */
  app.get('/profiles/:username/missing', { preHandler: guard }, async (req, reply) => {
    const parsed = usernameParams.safeParse(req.params);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    try {
      return await missingFrom(db, req.user!.id, parsed.data.username);
    } catch (err) {
      return fail(reply, err);
    }
  });
};

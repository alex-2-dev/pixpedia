import { checkAchievementsLater } from '../services/achievements';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { FEED_SCOPES, REACTION_KEYS, profileUpdateSchema } from '@pixpedia/shared';
import { requireAdmin, requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { feed, react } from '../services/activity';
import { avatarFile, listAvatars, reviewAvatar, uploadAvatar } from '../services/avatars';
import {
  acceptFriend,
  findUser,
  blockedBy,
  blockUser,
  friendsOf,
  linkedFriendSuggestions,
  listNotifications,
  markNotificationsRead,
  missingFrom,
  myProfile,
  publicProfile,
  removeFriend,
  requestFriend,
  searchUsers,
  unblockUser,
  unreadCount,
  updateProfile,
} from '../services/community';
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

  app.get('/me/profile', { preHandler: guard }, async (req) =>
    myProfile(db, req.user!.id, { settings, now: now() }),
  );

  app.put('/me/profile', { preHandler: guard }, async (req, reply) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    try {
      return await updateProfile(db, req.user!.id, parsed.data, now(), settings);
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

  /** Une action sur un joueur désigné par son pseudo. */
  const onPlayer = (
    method: 'post' | 'delete',
    path: string,
    run: (userId: number, username: string) => Promise<unknown>,
  ) =>
    app[method](path, { preHandler: guard }, async (req, reply) => {
      const parsed = usernameParams.safeParse(req.params);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      try {
        return (await run(req.user!.id, parsed.data.username)) ?? { ok: true };
      } catch (err) {
        return fail(reply, err);
      }
    });

  app.get('/friends', { preHandler: guard }, async (req) => ({
    ...(await friendsOf(db, req.user!.id)),
    blocked: await blockedBy(db, req.user!.id),
    fromLinked: await linkedFriendSuggestions(db, req.user!.id),
  }));
  onPlayer('post', '/friends/:username', (u, name) => requestFriend(db, u, name, now()));
  onPlayer('post', '/friends/:username/accept', async (u, name) => {
    const res = await acceptFriend(db, u, name, now());
    // Succès « amis » des deux côtés.
    const other = await findUser(db, name);
    for (const id of [u, other?.id])
      if (id) checkAchievementsLater(db, settings, id, now(), (e) => app.log.error(e));
    return res;
  });
  onPlayer('delete', '/friends/:username', (u, name) => removeFriend(db, u, name));
  onPlayer('post', '/blocks/:username', (u, name) => blockUser(db, u, name, now()));
  onPlayer('delete', '/blocks/:username', (u, name) => unblockUser(db, u, name));

  app.get('/players/search', { preHandler: guard }, async (req, reply) => {
    const parsed = z.object({ q: z.string().max(40).default('') }).safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    return { players: await searchUsers(db, req.user!.id, parsed.data.q) };
  });

  app.get('/me/notifications', { preHandler: guard }, async (req) =>
    listNotifications(db, req.user!.id),
  );
  app.get('/me/notifications/unread', { preHandler: guard }, async (req) => ({
    unread: await unreadCount(db, req.user!.id),
  }));
  app.post('/me/notifications/read', { preHandler: guard }, async (req) => {
    await markNotificationsRead(db, req.user!.id, now());
    return { ok: true };
  });

  /** Fil d'activité (§25.5) : amis, clan ou global ; pagination par identifiant. */
  app.get('/feed', { preHandler: guard }, async (req, reply) => {
    const parsed = z
      .object({
        scope: z.enum(FEED_SCOPES).default('friends'),
        before: z.coerce.number().int().positive().optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    return feed(db, req.user!.id, parsed.data.scope, parsed.data.before ?? null);
  });

  app.post('/feed/:id/react', { preHandler: guard }, async (req, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z
      .object({ reaction: z.enum(REACTION_KEYS).nullable() })
      .strict()
      .safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      await react(db, req.user!.id, params.data.id, body.data.reaction, now());
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Photo de profil importée : ré-encodée, visible des autres après validation. */
  app.post(
    '/me/avatar',
    {
      preHandler: guard,
      bodyLimit: 8 * 1024 * 1024,
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
    },
    async (req, reply) => {
      const parsed = z
        .object({ image: z.string().max(8 * 1024 * 1024) })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      try {
        return await uploadAvatar(db, req.user!.id, parsed.data.image, now());
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /** Image d'une photo de profil (validée : publique ; sinon son auteur et les admins). */
  app.get('/avatars/:id', async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    try {
      const file = await avatarFile(db, req.user, p.data.id);
      return reply
        .type('image/webp')
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', file.public ? 'public, max-age=86400' : 'private, no-store')
        .send(file.image);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.get('/admin/avatars', { preHandler: requireAdmin }, async (req, reply) => {
    const q = z
      .object({ status: z.enum(['pending', 'approved', 'rejected']).default('pending') })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    return { avatars: await listAvatars(db, q.data.status) };
  });

  app.post('/admin/avatars/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z.object({ approve: z.boolean() }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      await reviewAvatar(db, req.user!.id, p.data.id, body.data.approve, now());
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });
};

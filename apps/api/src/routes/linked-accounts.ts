import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { discordAccounts, twitchLinks, type Db, type Settings } from '@pixpedia/db';
import { LINKED_RULES } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { SESSION_COOKIE, createSession, deleteSession } from '../auth/sessions';
import { ApiError, sendInvalid } from '../errors';
import {
  areLinked,
  discordGroup,
  discordOf,
  linkedConfig,
  notBanned,
  primaryLeft,
  setPrimary,
} from '../services/linked-accounts';
import { requireFlag } from './settings';
import { recordLogin } from '../services/login-events';
import { cookieDomain } from '../auth/cookie-domain';

/**
 * « Mes comptes liés » et sélecteur de compte (§25.3.1, `FEATURE_LINKED_ACCOUNTS`) : groupe
 * Discord, compte principal, changement de compte sans mot de passe entre comptes du même
 * groupe (une session par compte, vérifiée par le serveur à chaque changement).
 */
export const linkedAccountsRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  cookieSecure: boolean;
  cookiePath: string;
  now: () => Date;
}> = async (app, { db, settings, cookieSecure, cookiePath, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_LINKED_ACCOUNTS')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError)
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    throw err;
  };

  app.get('/me/accounts', { preHandler: guard }, async (req) => {
    const me = req.user!.id;
    const link = await discordOf(db, me);
    const group = link ? await discordGroup(db, link.discordId) : null;
    const [twitch] = await db
      .select({ username: twitchLinks.username })
      .from(twitchLinks)
      .where(eq(twitchLinks.userId, me));
    const left = group ? await primaryLeft(db, settings, group.account, now()) : null;
    return {
      discord: group
        ? {
            username: group.account.username,
            dmSeasonReminder: group.account.dmSeasonReminder,
            // `null` : changement libre (hors saison).
            primaryChangesLeft: left === Infinity ? null : left,
          }
        : null,
      accounts: (group?.members ?? []).map((m) => ({
        id: m.userId,
        username: m.username,
        isPrimary: m.isPrimary,
        active: m.userId === me,
        banned: m.banned,
      })),
      twitch: twitch ? { username: twitch.username } : null,
      max: (await linkedConfig(settings)).maxAccounts,
      rules: LINKED_RULES,
    };
  });

  /**
   * Changement de compte : le serveur vérifie que les deux comptes sont dans le même groupe
   * Discord et que la cible n'est pas bannie, ouvre une session pour la cible et ferme
   * l'ancienne. Aucun mot de passe : le groupe a été prouvé par l'OAuth Discord de chaque compte.
   */
  app.post(
    '/me/switch',
    { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = z.object({ userId: z.number().int().positive() }).strict().safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      const target = body.data.userId;
      if (!(await areLinked(db, req.user!.id, target)) || !(await notBanned(db, [target])).length) {
        return reply.code(403).send({ error: 'switch_not_linked' });
      }
      const session = await createSession(db, target);
      const old = req.cookies[SESSION_COOKIE];
      if (old) await deleteSession(db, old);
      reply.setCookie(SESSION_COOKIE, session.token, {
        httpOnly: true,
        secure: cookieSecure,
        sameSite: 'lax',
        path: cookiePath,
        domain: cookieDomain(),
        expires: session.expiresAt,
      });
      await recordLogin(db, req, target, 'switch', now());
      return { ok: true, userId: target };
    },
  );

  /** Compte principal (une fois par saison). */
  app.post('/me/primary', { preHandler: guard }, async (req, reply) => {
    const body = z.object({ userId: z.number().int().positive() }).strict().safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const link = await discordOf(db, req.user!.id);
    if (!link) return reply.code(404).send({ error: 'link_not_found' });
    try {
      const r = await setPrimary(db, settings, link.discordId, body.data.userId, now());
      return { ok: true, changed: r.changed };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Option lue par le bot : rappel des packs de saison à 23 h en message privé. */
  app.put('/me/discord/settings', { preHandler: guard }, async (req, reply) => {
    const body = z.object({ dmSeasonReminder: z.boolean() }).strict().safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const link = await discordOf(db, req.user!.id);
    if (!link) return reply.code(404).send({ error: 'link_not_found' });
    await db
      .update(discordAccounts)
      .set({ dmSeasonReminder: body.data.dmSeasonReminder, updatedAt: now() })
      .where(eq(discordAccounts.discordId, link.discordId));
    return { ok: true };
  });
};

import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { SESSION_COOKIE, createSession } from '../auth/sessions';
import { ApiError, sendInvalid } from '../errors';
import {
  OAUTH_PROVIDERS,
  finishOAuth,
  linksOf,
  startOAuth,
  unlink,
  type OAuthConfig,
} from '../services/oauth';
import { requireFlag } from './settings';

const providerParams = z.object({ provider: z.enum(OAUTH_PROVIDERS) });
const STATE_COOKIE = 'pixpedia_oauth_state';

/**
 * Discord et Twitch (lot 5, `FEATURE_COMMUNITY`, §25.3) : liaison depuis les réglages,
 * connexion par un compte lié. Les retours du fournisseur redirigent vers le jeu avec un code
 * d'erreur lisible (`?oauth=…`), jamais une page d'erreur brute.
 */
export const oauthRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  oauth: OAuthConfig;
  cookieSecure: boolean;
  cookiePath: string;
  now: () => Date;
}> = async (app, { db, settings, oauth, cookieSecure, cookiePath, now }) => {
  const flag = requireFlag(settings, 'FEATURE_COMMUNITY');
  const base = oauth.publicUrl.replace(/\/$/, '');

  /** Fournisseurs proposés sur la page de connexion. */
  app.get('/auth/oauth/providers', { preHandler: flag }, async () => ({
    providers: OAUTH_PROVIDERS.filter((p) => oauth.credentials[p]),
    // Invitation du serveur Discord officiel (menu), si elle est configurée.
    discordInvite: process.env.DISCORD_INVITE_URL || null,
  }));

  app.get(
    '/auth/oauth/:provider/start',
    {
      preHandler: flag,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const p = providerParams.safeParse(req.params);
      const q = z.object({ mode: z.enum(['link', 'login']).default('login') }).safeParse(req.query);
      if (!p.success) return sendInvalid(reply, p.error);
      if (!q.success) return sendInvalid(reply, q.error);
      try {
        const { url, state } = await startOAuth(
          db,
          oauth,
          p.data.provider,
          q.data.mode,
          req.user?.id ?? null,
          now(),
        );
        // État lié au navigateur (vérifié au retour), 10 minutes, jamais lisible par la page.
        reply.setCookie(STATE_COOKIE, state, {
          httpOnly: true,
          secure: cookieSecure,
          sameSite: 'lax',
          path: cookiePath,
          maxAge: 600,
        });
        return reply.redirect(url);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        return reply.redirect(
          q.data.mode === 'link'
            ? `${base}/reglages?liaison=${err.code}`
            : `${base}/connexion?oauth=${err.code}`,
        );
      }
    },
  );

  app.get(
    '/auth/oauth/:provider/callback',
    {
      preHandler: flag,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const p = providerParams.safeParse(req.params);
      if (!p.success) return sendInvalid(reply, p.error);
      const q = z
        .object({ code: z.string().min(1).max(500), state: z.string().min(1).max(200) })
        .safeParse(req.query);
      // Refus chez le fournisseur (`?error=access_denied`) : retour à la page de départ.
      if (!q.success) return reply.redirect(`${base}/connexion?oauth=oauth_cancelled`);
      try {
        const browser = { state: req.cookies[STATE_COOKIE], userId: req.user?.id ?? null };
        reply.clearCookie(STATE_COOKIE, { path: cookiePath });
        const done = await finishOAuth(
          db,
          oauth,
          p.data.provider,
          q.data.code,
          q.data.state,
          browser,
          now(),
        );
        if (done.mode === 'link')
          return reply.redirect(`${base}/reglages?liaison=${p.data.provider}`);
        const session = await createSession(db, done.userId);
        reply.setCookie(SESSION_COOKIE, session.token, {
          httpOnly: true,
          secure: cookieSecure,
          sameSite: 'lax',
          path: cookiePath,
          expires: session.expiresAt,
        });
        return reply.redirect(`${base}/`);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        // Une liaison ratée revient aux réglages, une connexion ratée à la page de connexion.
        const linking = !!req.user && err.code !== 'oauth_not_linked';
        return reply.redirect(
          linking ? `${base}/reglages?liaison=${err.code}` : `${base}/connexion?oauth=${err.code}`,
        );
      }
    },
  );

  app.get('/me/links', { preHandler: [requireUser, flag] }, async (req) => ({
    links: await linksOf(db, oauth, req.user!.id),
  }));

  app.delete('/me/links/:provider', { preHandler: [requireUser, flag] }, async (req, reply) => {
    const p = providerParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    await unlink(db, req.user!.id, p.data.provider);
    return { ok: true };
  });
};

import { sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { preregByToken } from '../services/preregistration';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { DISCORD_INVITE } from '@pixpedia/shared';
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
import { recordLogin } from '../services/login-events';
import { cookieDomain } from '../auth/cookie-domain';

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
  /** Page de retour d'une liaison (réussie ou non), avec la fin du délai le cas échéant. */
  const linkPage = (code: string, err?: ApiError) => {
    const until = err?.details?.until;
    return `${base}/moi/comptes-lies?liaison=${code}${typeof until === 'string' ? `&jusqua=${encodeURIComponent(until)}` : ''}`;
  };

  // OAuth simulé (tests) : page d'autorisation factice, jamais en production.
  if (oauth.fake) {
    const fakeQuery = z.object({
      provider: z.enum(OAUTH_PROVIDERS),
      state: z.string().min(1).max(200),
    });
    app.get('/auth/oauth/fake/authorize', async (req, reply) => {
      const q = fakeQuery.safeParse(req.query);
      if (!q.success) return sendInvalid(reply, q.error);
      return reply.type('text/html').send(`<!doctype html><meta charset="utf-8">
<title>OAuth simulé</title>
<form method="get" action="${base}/api/auth/oauth/fake/approve">
<p>Fournisseur : ${q.data.provider}</p>
<input type="hidden" name="provider" value="${q.data.provider}">
<input type="hidden" name="state" value="${q.data.state}">
<label>Identifiant <input name="id" value="1000"></label>
<label>Pseudo <input name="username" value="testeur"></label>
<button>Autoriser</button>
</form>`);
    });
    app.get('/auth/oauth/fake/approve', async (req, reply) => {
      const q = fakeQuery
        .extend({ id: z.string().regex(/^\d{1,20}$/), username: z.string().min(1).max(32) })
        .safeParse(req.query);
      if (!q.success) return sendInvalid(reply, q.error);
      const code = Buffer.from(
        JSON.stringify({ id: q.data.id, username: q.data.username }),
      ).toString('base64url');
      return reply.redirect(
        `${base}/api/auth/oauth/${q.data.provider}/callback?code=${code}&state=${encodeURIComponent(q.data.state)}`,
      );
    });
  }

  /** Fournisseurs proposés sur la page de connexion. */
  app.get('/auth/oauth/providers', { preHandler: flag }, async () => ({
    providers: OAUTH_PROVIDERS.filter((p) => oauth.credentials[p]),
    // Invitation du serveur Discord officiel (menu, accueil).
    discordInvite: process.env.DISCORD_INVITE_URL || DISCORD_INVITE,
  }));

  app.get(
    '/auth/oauth/:provider/start',
    {
      // Pré-inscription (D1) : avant l'ouverture, même lot Communauté fermé.
      preHandler: async (req, reply) => {
        if ((req.query as { mode?: string }).mode !== 'prereg') return flag(req, reply);
      },
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const p = providerParams.safeParse(req.params);
      const q = z
        .object({
          mode: z.enum(['link', 'login', 'prereg']).default('login'),
          jeton: z.string().min(10).max(100).optional(),
        })
        .safeParse(req.query);
      if (!p.success) return sendInvalid(reply, p.error);
      if (!q.success) return sendInvalid(reply, q.error);
      try {
        const preregId =
          q.data.mode === 'prereg' && q.data.jeton ? await preregByToken(db, q.data.jeton) : null;
        const { url, state } = await startOAuth(
          db,
          oauth,
          p.data.provider,
          q.data.mode,
          req.user?.id ?? null,
          now(),
          preregId,
        );
        // État lié au navigateur (vérifié au retour), 10 minutes, jamais lisible par la page.
        reply.setCookie(STATE_COOKIE, state, {
          httpOnly: true,
          secure: cookieSecure,
          sameSite: 'lax',
          path: cookiePath,
          domain: cookieDomain(),
          maxAge: 600,
        });
        return reply.redirect(url);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        return reply.redirect(
          q.data.mode === 'link'
            ? linkPage(err.code, err)
            : q.data.mode === 'prereg'
              ? `${base}/preinscription?discord=${err.code}`
              : `${base}/connexion?oauth=${err.code}`,
        );
      }
    },
  );

  app.get(
    '/auth/oauth/:provider/callback',
    {
      // Retour d'une pré-inscription (D1) : même lot Communauté fermé.
      preHandler: async (req, reply) => {
        const state = (req.query as { state?: string }).state;
        if (state) {
          const { rows } = await db.execute<{ mode: string }>(
            sql`select mode from oauth_states where state = ${state}`,
          );
          if (rows[0]?.mode === 'prereg') return;
        }
        return flag(req, reply);
      },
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
        reply.clearCookie(STATE_COOKIE, { path: cookiePath, domain: cookieDomain() });
        const done = await finishOAuth(
          db,
          oauth,
          p.data.provider,
          q.data.code,
          q.data.state,
          browser,
          now(),
          settings,
        );
        if (done.mode === 'link') return reply.redirect(linkPage(p.data.provider));
        if (done.mode === 'prereg') return reply.redirect(`${base}/preinscription?discord=ok`);
        const session = await createSession(db, done.userId);
        await recordLogin(db, req, done.userId, p.data.provider, now());
        reply.setCookie(SESSION_COOKIE, session.token, {
          httpOnly: true,
          secure: cookieSecure,
          sameSite: 'lax',
          path: cookiePath,
          domain: cookieDomain(),
          expires: session.expiresAt,
        });
        return reply.redirect(`${base}/`);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        // Une liaison ratée revient aux réglages, une connexion ratée à la page de connexion.
        const linking = !!req.user && err.code !== 'oauth_not_linked';
        return reply.redirect(
          linking ? linkPage(err.code, err) : `${base}/connexion?oauth=${err.code}`,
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
    await unlink(db, req.user!.id, p.data.provider, now());
    return { ok: true };
  });
};

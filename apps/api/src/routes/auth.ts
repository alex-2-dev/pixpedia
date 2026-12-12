import { clientIp } from '../client-ip';
import { attachReferral, hashIp, recordDevice } from '../services/referral';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { currencyLedger, inviteCodes, users, type Db, type Settings } from '@pixpedia/db';
import {
  canEnterEnv,
  deployEnv,
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetSchema,
  registerSchema,
} from '@pixpedia/shared';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../auth/password';
import { SESSION_COOKIE, createSession, deleteSession } from '../auth/sessions';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { economyRules } from '../services/economy';
import { sendVerificationEmail, verifyEmailToken } from '../services/email-verification';
import { requestPasswordReset, resetPassword } from '../services/password-reset';
import type { Mailer } from '../services/mailer';
import { assertUsernameNotReserved, grantPreregRewards } from '../services/preregistration';
import { recordLogin } from '../services/login-events';
import { siteSetting } from './admin-site';
import { cookieDomain } from '../auth/cookie-domain';

const verifyBody = z.object({ token: z.string().min(20).max(100) }).strict();

export interface AuthRouteOptions {
  db: Db;
  cookieSecure: boolean;
  /** Chemin du cookie : / (sous-domaines pixpedia.fr depuis le 12/12 ; /pixpedia/ du temps de alex2-server.fr). */
  cookiePath: string;
  registrationMode: 'open' | 'invite';
  settings: Settings;
  mailer: Mailer;
  /** Adresse publique du jeu, pour les liens des emails (`https://beta.pixpedia.fr`). */
  publicUrl: string;
  /** Heure du jeu (accélérée en dev) : date de création du compte, 7 premiers jours. */
  now?: () => Date;
}

export const authRoutes: FastifyPluginAsync<AuthRouteOptions> = async (
  app,
  { db, cookieSecure, cookiePath, registrationMode, settings, mailer, publicUrl, now: clock },
) => {
  const gameNow = clock ?? (() => new Date());
  /** Envoi du lien de vérification, sans jamais faire échouer la requête qui le déclenche. */
  const sendVerification = async (userId: number) => {
    try {
      return await sendVerificationEmail(db, mailer, { userId, publicUrl });
    } catch (err) {
      app.log.error(err, 'email de vérification non envoyé');
      return 'not_sent' as const;
    }
  };

  /** Ce que le formulaire d'inscription doit demander. */
  app.get('/auth/config', async () => ({ inviteOnly: registrationMode === 'invite' }));

  const setSessionCookie = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: 'lax',
      path: cookiePath,
      domain: cookieDomain(),
      expires,
    });

  // Limites anti-abus : inscriptions et tentatives de connexion par IP (spec §11).
  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
      // Bêta séparée : pas d'inscription, les comptes viennent du jeu (synchro de nuit).
      if (deployEnv(process.env) === 'beta')
        return reply.code(403).send({ error: 'beta_testers_only' });
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      const input = parsed.data;

      const [taken] = await db
        .select({
          username: sql<boolean>`lower(${users.username}) = lower(${input.username})`,
        })
        .from(users)
        .where(
          sql`lower(${users.username}) = lower(${input.username}) or lower(${users.email}) = ${input.email}`,
        )
        .limit(1);
      if (taken) {
        // Pas de distinction pseudo / email pris côté email, pour ne pas révéler les comptes existants.
        return reply
          .code(409)
          .send({ error: taken.username ? 'username_taken' : 'account_exists' });
      }

      // Pseudo réservé par une pré-inscription confirmée (retours D1), 7 jours après l'ouverture.
      try {
        await assertUsernameNotReserved(
          db,
          settings,
          input.username,
          input.inviteCode ?? null,
          gameNow(),
        );
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
      const passwordHash = await hashPassword(input.password);
      const rules = await economyRules(settings, db, gameNow());
      const signupShards = rules.enabled ? rules.config['shards.signup'] : 0;
      // Plafond de comptes de la bêta (dashboard admin), vérifié avant l'inscription.
      const maxAccounts = await siteSetting<number | null>(db, 'beta.maxAccounts', null);
      if (maxAccounts !== null) {
        const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from users`);
        if (rows[0]!.n >= maxAccounts) return reply.code(403).send({ error: 'beta_full' });
      }
      // Bêta fermée : le code est vérifié et consommé dans la même transaction que l'inscription.
      const user = await db.transaction(async (tx) => {
        let inviteCode: string | null = null;
        if (registrationMode === 'invite') {
          if (!input.inviteCode) return null;
          const [invite] = await tx
            .select()
            .from(inviteCodes)
            .where(eq(inviteCodes.code, input.inviteCode))
            .for('update');
          if (
            !invite ||
            invite.uses >= invite.maxUses ||
            (invite.expiresAt && invite.expiresAt.getTime() < Date.now())
          ) {
            return null;
          }
          await tx
            .update(inviteCodes)
            .set({ uses: sql`${inviteCodes.uses} + 1` })
            .where(eq(inviteCodes.code, invite.code));
          inviteCode = invite.code;
        }
        const now = gameNow();
        const [created] = await tx
          .insert(users)
          .values({
            username: input.username,
            email: input.email,
            passwordHash,
            countryCode: input.countryCode,
            ageConfirmedAt: now,
            termsAcceptedAt: now,
            inviteCode,
            createdAt: now,
            signupIpHash: hashIp(clientIp(req)),
            // Éclats de départ (spec §26.6) : la boutique sert dès le premier jour.
            shards: signupShards,
          })
          .returning({ id: users.id, username: users.username });
        if (signupShards > 0) {
          await tx.insert(currencyLedger).values({
            userId: created!.id,
            currency: 'shards',
            delta: signupShards,
            reason: 'signup',
          });
        }
        return created!;
      });
      if (!user) return reply.code(403).send({ error: 'invalid_invite' });
      await recordDevice(db, user.id, input.device, gameNow());
      // Pré-inscription : l'email n'est pas encore prouvé, sauf avec le code d'invitation envoyé à
      // cette adresse ; sinon les récompenses viennent à la vérification de l'email (ou par Discord).
      if (input.inviteCode) {
        await grantPreregRewards(
          db,
          settings,
          user.id,
          { email: input.email, inviteCode: input.inviteCode },
          gameNow(),
        );
      }
      // Parrainage (lot 8) : un code invalide ne bloque jamais l'inscription.
      let referral: { referrer: string } | { error: string } | null = null;
      if (input.referralCode && (await settings.flags()).FEATURE_REFERRAL) {
        referral = await attachReferral(db, settings, user.id, input.referralCode, gameNow()).catch(
          (err) => ({ error: err instanceof ApiError ? err.code : 'referral_invalid' }),
        );
      }
      const session = await createSession(db, user!.id);
      setSessionCookie(reply, session.token, session.expiresAt);
      if ((await settings.flags()).FEATURE_EMAIL_VERIFICATION) await sendVerification(user.id);
      return reply.code(201).send({ user, referral });
    },
  );

  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      const { email, password } = parsed.data;

      const [user] = await db
        .select({
          id: users.id,
          username: users.username,
          passwordHash: users.passwordHash,
          bannedAt: users.bannedAt,
          role: users.role,
          betaTester: users.betaTester,
        })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`);
      const ok = user
        ? await verifyPassword(user.passwordHash, password)
        : await verifyAgainstDummy(password);
      if (!user || !ok) return reply.code(401).send({ error: 'invalid_credentials' });
      if (user.bannedAt) return reply.code(403).send({ error: 'account_banned' });
      if (!canEnterEnv(deployEnv(process.env), user))
        return reply.code(403).send({ error: 'beta_testers_only' });

      const session = await createSession(db, user.id);
      setSessionCookie(reply, session.token, session.expiresAt);
      await recordDevice(db, user.id, parsed.data.device, gameNow());
      await recordLogin(db, req, user.id, 'password', gameNow());
      return { user: { id: user.id, username: user.username } };
    },
  );

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: cookiePath, domain: cookieDomain() });
    return reply.code(204).send();
  });

  /** Lien reçu par email : marche aussi sans être connecté (autre appareil). */
  app.post(
    '/auth/verify-email',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = verifyBody.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      const result = await verifyEmailToken(db, body.data.token);
      if (result === 'invalid') return reply.code(400).send({ error: 'invalid_token' });
      // Email prouvé : récompenses d'une pré-inscription faite avec cette adresse (retours D1).
      await grantPreregRewards(db, settings, result.userId, { email: result.email }, gameNow());
      return { verified: true };
    },
  );

  /**
   * Mot de passe oublié (26/10) : même réponse que l'adresse soit inscrite ou non ; lien d'une
   * heure par email. 5 demandes par heure et par adresse IP, 3 liens par heure et par compte.
   */
  app.post(
    '/auth/password-reset',
    { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = passwordResetSchema.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        await requestPasswordReset(db, mailer, { email: body.data.email, publicUrl });
      } catch (err) {
        app.log.error(err, 'email de mot de passe oublié non envoyé');
      }
      return { ok: true };
    },
  );

  /** Nouveau mot de passe depuis le lien reçu : ferme toutes les sessions du compte. */
  app.post(
    '/auth/password-reset/confirm',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = passwordResetConfirmSchema.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      const result = await resetPassword(db, body.data.token, body.data.password);
      if (result === 'invalid') return reply.code(400).send({ error: 'invalid_token' });
      return { reset: true };
    },
  );

  /** « Renvoyer le mail » : 3 fois par heure au plus. */
  app.post(
    '/me/email-verification',
    { preHandler: requireUser, config: { rateLimit: { max: 3, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const result = await sendVerification(req.user!.id);
      if (result === 'already_verified') return reply.code(409).send({ error: 'already_verified' });
      if (result === 'not_sent') return reply.code(503).send({ error: 'mail_unavailable' });
      return { sent: true };
    },
  );
};

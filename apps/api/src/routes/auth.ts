import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { inviteCodes, users, type Db } from '@pixpedia/db';
import { loginSchema, registerSchema } from '@pixpedia/shared';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../auth/password';
import { SESSION_COOKIE, createSession, deleteSession } from '../auth/sessions';
import { sendInvalid } from '../errors';

export interface AuthRouteOptions {
  db: Db;
  cookieSecure: boolean;
  /** Chemin du cookie : /pixpedia/ en prod, pour ne pas l'envoyer aux autres sites du domaine. */
  cookiePath: string;
  registrationMode: 'open' | 'invite';
}

export const authRoutes: FastifyPluginAsync<AuthRouteOptions> = async (
  app,
  { db, cookieSecure, cookiePath, registrationMode },
) => {
  /** Ce que le formulaire d'inscription doit demander. */
  app.get('/auth/config', async () => ({ inviteOnly: registrationMode === 'invite' }));

  const setSessionCookie = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: 'lax',
      path: cookiePath,
      expires,
    });

  // Limites anti-abus : inscriptions et tentatives de connexion par IP (spec §11).
  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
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

      const passwordHash = await hashPassword(input.password);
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
        const now = new Date();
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
          })
          .returning({ id: users.id, username: users.username });
        return created!;
      });
      if (!user) return reply.code(403).send({ error: 'invalid_invite' });
      const session = await createSession(db, user!.id);
      setSessionCookie(reply, session.token, session.expiresAt);
      return reply.code(201).send({ user });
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
        .select({ id: users.id, username: users.username, passwordHash: users.passwordHash })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`);
      const ok = user
        ? await verifyPassword(user.passwordHash, password)
        : await verifyAgainstDummy(password);
      if (!user || !ok) return reply.code(401).send({ error: 'invalid_credentials' });

      const session = await createSession(db, user.id);
      setSessionCookie(reply, session.token, session.expiresAt);
      return { user: { id: user.id, username: user.username } };
    },
  );

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: cookiePath });
    return reply.code(204).send();
  });
};

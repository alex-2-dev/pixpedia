import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import { staffRecoveryCodes, staffTotp, users, type Db } from '@pixpedia/db';
import { REAUTH_SECONDS, isStaff } from '@pixpedia/shared';
import {
  ADMIN_COOKIE,
  adminCookiePath,
  clientAddress,
  closeOtherSessions,
  createAdminSession,
  findAdminSession,
  ipHash,
  markReauth,
  markVerified,
} from '../auth/admin';
import { verifyAgainstDummy, verifyPassword } from '../auth/password';
import {
  decryptSecret,
  encryptSecret,
  hashRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUrl,
  totpKey,
  verifyTotp,
} from '../auth/totp';
import { sendInvalid } from '../errors';

/**
 * Connexion au dashboard admin : email + mot de passe (comptes de jeu avec un rôle staff),
 * puis **double authentification obligatoire** (enrôlement TOTP à la première connexion,
 * 10 codes de secours). Ré-authentification par un code pour les actions sensibles.
 * Chaque connexion, réussie ou non, est journalisée.
 */
export const adminAuthRoutes: FastifyPluginAsync<{
  db: Db;
  cookieSecure: boolean;
  cookiePath: string;
  now: () => Date;
}> = async (app, { db, cookieSecure, cookiePath, now }) => {
  const key = totpKey(process.env);
  const path = adminCookiePath(cookiePath);
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' }, auditSelf: true } };
  const log = (userId: number | null, action: string, req: FastifyRequest, details: object = {}) =>
    db.execute(sql`
      insert into moderation_log (admin_id, action, details, ip_hash, created_at)
      values (${userId}, ${action}, ${JSON.stringify(details)}::jsonb, ${ipHash(clientAddress(req))}, ${now()})
    `);
  const session = (req: FastifyRequest) => findAdminSession(db, req.cookies[ADMIN_COOKIE], now());
  const totpOf = async (userId: number) =>
    (await db.select().from(staffTotp).where(eq(staffTotp.userId, userId)))[0] ?? null;

  /** Code TOTP ou code de secours ; vrai si accepté (et marqué utilisé). */
  async function checkCode(userId: number, code: string): Promise<boolean> {
    const t = await totpOf(userId);
    if (!t?.confirmedAt) return false;
    const clean = code.replace(/\s/g, '');
    if (/^\d{6}$/.test(clean)) {
      const step = verifyTotp(decryptSecret(key, t.secretEnc), clean, now(), t.lastStep ?? null);
      if (step === null) return false;
      // Anti-rejeu : le pas accepté ne pourra plus resservir (mise à jour conditionnelle).
      const done = await db
        .update(staffTotp)
        .set({ lastStep: step })
        .where(
          and(
            eq(staffTotp.userId, userId),
            sql`(${staffTotp.lastStep} is null or ${staffTotp.lastStep} < ${step})`,
          ),
        )
        .returning();
      return done.length > 0;
    }
    const used = await db
      .update(staffRecoveryCodes)
      .set({ usedAt: now() })
      .where(
        and(
          eq(staffRecoveryCodes.userId, userId),
          eq(staffRecoveryCodes.codeHash, hashRecoveryCode(clean)),
          isNull(staffRecoveryCodes.usedAt),
        ),
      )
      .returning();
    return used.length > 0;
  }

  const setCookie = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(ADMIN_COOKIE, token, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: 'strict',
      path,
      expires,
    });

  app.post('/admin/auth/login', strict, async (req, reply) => {
    const b = z
      .object({
        email: z.string().trim().toLowerCase().email().max(200),
        password: z.string().min(1).max(200),
      })
      .safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const [u] = await db
      .select({
        id: users.id,
        username: users.username,
        role: users.role,
        hash: users.passwordHash,
        banned: users.bannedAt,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${b.data.email}`);
    const ok = u
      ? await verifyPassword(u.hash, b.data.password)
      : await verifyAgainstDummy(b.data.password);
    // Même réponse pour un mauvais mot de passe et un compte sans rôle staff.
    if (!u || !ok || !isStaff(u.role) || u.banned) {
      await log(u?.id ?? null, 'admin_login_failed', req, {
        email: b.data.email.slice(0, 3) + '…',
      });
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    const s = await createAdminSession(db, u.id, clientAddress(req), now());
    // Le cookie peut vivre 8 h ; la session en base n'en vaut que 10 minutes avant le code.
    setCookie(reply, s.token, new Date(now().getTime() + 8 * 3_600_000));
    const t = await totpOf(u.id);
    return { username: u.username, role: u.role, needsEnroll: !t?.confirmedAt };
  });

  /** État de la session (application admin). */
  app.get('/admin/auth/me', async (req, reply) => {
    const s = await session(req);
    if (!s) return reply.code(401).send({ error: 'admin_unauthenticated' });
    const t = await totpOf(s.userId);
    const reauthUntil = s.reauthAt ? new Date(s.reauthAt.getTime() + REAUTH_SECONDS * 1000) : null;
    return {
      id: s.userId,
      username: s.username,
      role: s.role,
      verified: !!s.verifiedAt,
      needsEnroll: !t?.confirmedAt,
      expiresAt: s.expiresAt,
      reauthUntil,
    };
  });

  /** Enrôlement : nouveau secret (tant qu'il n'est pas confirmé), QR code et clé à recopier. */
  app.post('/admin/auth/enroll/start', strict, async (req, reply) => {
    const s = await session(req);
    if (!s) return reply.code(401).send({ error: 'admin_unauthenticated' });
    const t = await totpOf(s.userId);
    if (t?.confirmedAt) return reply.code(409).send({ error: 'totp_already_enrolled' });
    const secret = newTotpSecret();
    await db
      .insert(staffTotp)
      .values({ userId: s.userId, secretEnc: encryptSecret(key, secret) })
      .onConflictDoUpdate({
        target: staffTotp.userId,
        set: { secretEnc: encryptSecret(key, secret), lastStep: null },
      });
    const url = otpauthUrl(secret, s.username);
    return {
      secret,
      otpauthUrl: url,
      qrSvg: await QRCode.toString(url, { type: 'svg', margin: 1 }),
    };
  });

  /** Confirmation de l'enrôlement par un premier code : session vérifiée, codes de secours. */
  app.post('/admin/auth/enroll/confirm', strict, async (req, reply) => {
    const s = await session(req);
    if (!s) return reply.code(401).send({ error: 'admin_unauthenticated' });
    const b = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    const t = await totpOf(s.userId);
    if (!t || t.confirmedAt) return reply.code(409).send({ error: 'totp_not_started' });
    const step = verifyTotp(decryptSecret(key, t.secretEnc), b.data.code, now(), null);
    if (step === null) {
      await log(s.userId, 'admin_totp_failed', req, { enroll: true });
      return reply.code(401).send({ error: 'totp_invalid' });
    }
    const codes = newRecoveryCodes();
    await db.transaction(async (tx) => {
      await tx
        .update(staffTotp)
        .set({ confirmedAt: now(), lastStep: step })
        .where(eq(staffTotp.userId, s.userId));
      await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, s.userId));
      await tx
        .insert(staffRecoveryCodes)
        .values(codes.map((c) => ({ userId: s.userId, codeHash: hashRecoveryCode(c) })));
    });
    await markVerified(db, s.tokenHash, now());
    // Nouvel appareil de double authentification : les autres sessions sont fermées.
    await closeOtherSessions(db, s.userId, s.tokenHash);
    await log(s.userId, 'admin_totp_enrolled', req);
    // Montrés une seule fois.
    return { ok: true, recoveryCodes: codes };
  });

  /** Double authentification d'une session (code à 6 chiffres ou code de secours). */
  app.post('/admin/auth/verify', strict, async (req, reply) => {
    const s = await session(req);
    if (!s) return reply.code(401).send({ error: 'admin_unauthenticated' });
    const b = z.object({ code: z.string().trim().min(6).max(20) }).safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    if (!(await checkCode(s.userId, b.data.code))) {
      await log(s.userId, 'admin_totp_failed', req);
      return reply.code(401).send({ error: 'totp_invalid' });
    }
    await markVerified(db, s.tokenHash, now());
    await log(s.userId, 'admin_login', req);
    return { ok: true };
  });

  /** Nouveau code pour les actions sensibles (valable 5 minutes). */
  app.post('/admin/auth/reauth', strict, async (req, reply) => {
    const s = await session(req);
    if (!s?.verifiedAt) return reply.code(401).send({ error: 'admin_unauthenticated' });
    const b = z.object({ code: z.string().trim().min(6).max(20) }).safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    if (!(await checkCode(s.userId, b.data.code))) {
      await log(s.userId, 'admin_totp_failed', req, { reauth: true });
      return reply.code(401).send({ error: 'totp_invalid' });
    }
    await markReauth(db, s.tokenHash, now());
    return { ok: true, reauthUntil: new Date(now().getTime() + REAUTH_SECONDS * 1000) };
  });

  app.post('/admin/auth/logout', { config: { auditSelf: true } }, async (req, reply) => {
    const s = await session(req);
    if (s) {
      await db.execute(sql`delete from admin_sessions where token_hash = ${s.tokenHash}`);
      await log(s.userId, 'admin_logout', req);
    }
    reply.clearCookie(ADMIN_COOKIE, { path });
    return reply.code(204).send();
  });
};

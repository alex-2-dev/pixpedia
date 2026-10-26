import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { passwordResets, sessions, users, type Db } from '@pixpedia/db';
import { hashPassword } from '../auth/password';
import type { Mailer } from './mailer';

/** Durée de validité d'un lien « mot de passe oublié ». */
export const RESET_TTL_MS = 3600_000;
/** Liens envoyés au plus par compte et par heure (en plus de la limite par adresse IP). */
const RESET_PER_HOUR = 3;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Mot de passe oublié (26/10) : envoie un lien si l'adresse correspond à un compte. La réponse
 * est toujours la même (on ne révèle jamais si un email est inscrit).
 */
export async function requestPasswordReset(
  db: Db,
  mailer: Mailer,
  opts: { email: string; publicUrl: string; now?: Date },
): Promise<'sent' | 'ignored'> {
  const now = opts.now ?? new Date();
  const [user] = await db
    .select({ id: users.id, email: users.email, username: users.username })
    .from(users)
    .where(sql`lower(${users.email}) = ${opts.email.toLowerCase()}`);
  if (!user) return 'ignored';
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from password_resets
    where user_id = ${user.id} and created_at > ${now.toISOString()}::timestamptz - interval '1 hour'
  `);
  if (rows[0]!.n >= RESET_PER_HOUR) return 'ignored';
  const token = randomBytes(32).toString('base64url');
  await db.insert(passwordResets).values({
    tokenHash: hashToken(token),
    userId: user.id,
    email: user.email,
    createdAt: now,
    expiresAt: new Date(now.getTime() + RESET_TTL_MS),
  });
  const link = `${opts.publicUrl.replace(/\/$/, '')}/mot-de-passe-oublie/nouveau?jeton=${token}`;
  const sent = await mailer.send({
    to: user.email,
    subject: 'Pixpedia : choisis un nouveau mot de passe',
    text: [
      `Salut ${user.username},`,
      '',
      'Tu as demandé à changer ton mot de passe. Ouvre ce lien (valable 1 heure) :',
      link,
      '',
      'Si ce n’est pas toi, ignore ce message : ton mot de passe ne change pas.',
      'Pixpedia ne te demandera jamais ton mot de passe, ni par email ni par message privé.',
      '',
      'L’équipe Pixpedia',
    ].join('\n'),
  });
  return sent ? 'sent' : 'ignored';
}

/**
 * Nouveau mot de passe : le lien doit être valide, pas encore utilisé, et l'email du compte
 * inchangé. Toutes les sessions du compte sont fermées ; l'email est prouvé (vérifié).
 */
export async function resetPassword(
  db: Db,
  token: string,
  password: string,
  now = new Date(),
): Promise<{ userId: number } | 'invalid'> {
  const hash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(passwordResets)
      .innerJoin(users, eq(users.id, passwordResets.userId))
      .where(
        and(
          eq(passwordResets.tokenHash, hashToken(token)),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, now),
        ),
      )
      .for('update');
    if (!row || row.users.email.toLowerCase() !== row.password_resets.email.toLowerCase()) {
      return 'invalid';
    }
    const userId = row.users.id;
    // Ce lien et tous les autres liens encore valides du compte ne servent plus.
    await tx
      .update(passwordResets)
      .set({ usedAt: now })
      .where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
    await tx
      .update(users)
      .set({
        passwordHash: hash,
        emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${now.toISOString()}::timestamptz)`,
      })
      .where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    return { userId };
  });
}

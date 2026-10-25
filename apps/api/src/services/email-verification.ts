import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { emailVerifications, users, type Db } from '@pixpedia/db';
import type { Mailer } from './mailer';

/** Durée de validité d'un lien de vérification. */
export const VERIFY_TTL_MS = 48 * 3600_000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Crée un lien de vérification et l'envoie. Les liens précédents encore valides restent
 * utilisables (un joueur peut cliquer sur l'ancien mail). Renvoie `false` si l'adresse est déjà
 * vérifiée ou si aucun envoi n'est configuré.
 */
export async function sendVerificationEmail(
  db: Db,
  mailer: Mailer,
  opts: { userId: number; publicUrl: string; now?: Date },
): Promise<'sent' | 'already_verified' | 'not_sent'> {
  const now = opts.now ?? new Date();
  const [user] = await db
    .select({ email: users.email, username: users.username, verifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, opts.userId));
  if (!user) return 'not_sent';
  if (user.verifiedAt) return 'already_verified';
  const token = randomBytes(32).toString('base64url');
  await db.insert(emailVerifications).values({
    tokenHash: hashToken(token),
    userId: opts.userId,
    email: user.email,
    expiresAt: new Date(now.getTime() + VERIFY_TTL_MS),
  });
  const link = `${opts.publicUrl.replace(/\/$/, '')}/verifier-email?jeton=${token}`;
  const sent = await mailer.send({
    to: user.email,
    subject: 'Pixpedia : confirme ton adresse email',
    text: [
      `Salut ${user.username},`,
      '',
      'Pour confirmer ton adresse email sur Pixpedia, ouvre ce lien (valable 48 heures) :',
      link,
      '',
      'Si tu n’as pas créé de compte, ignore ce message.',
      '',
      'L’équipe Pixpedia',
    ].join('\n'),
  });
  return sent ? 'sent' : 'not_sent';
}

/**
 * Consomme un lien : l'adresse est vérifiée si le lien est valide, pas encore utilisé, et si
 * l'email du compte n'a pas changé depuis l'envoi. Le lien marche sans être connecté.
 */
export async function verifyEmailToken(
  db: Db,
  token: string,
  now = new Date(),
): Promise<{ userId: number; email: string } | 'invalid'> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(emailVerifications)
      .innerJoin(users, eq(users.id, emailVerifications.userId))
      .where(
        and(
          eq(emailVerifications.tokenHash, hashToken(token)),
          isNull(emailVerifications.usedAt),
          gt(emailVerifications.expiresAt, now),
        ),
      )
      .for('update');
    if (!row || row.users.email.toLowerCase() !== row.email_verifications.email.toLowerCase()) {
      return 'invalid';
    }
    await tx
      .update(emailVerifications)
      .set({ usedAt: now })
      .where(eq(emailVerifications.tokenHash, row.email_verifications.tokenHash));
    await tx
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${now})` })
      .where(eq(users.id, row.users.id));
    return { userId: row.users.id, email: row.users.email };
  });
}

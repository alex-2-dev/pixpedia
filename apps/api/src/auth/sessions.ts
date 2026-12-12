import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { sessions, users, type Db } from '@pixpedia/db';
import { canEnterEnv, deployEnv, sessionCookieName } from '@pixpedia/shared';

/** Cookie de session : celui du jeu, ou celui de la bêta séparée (`SESSION_COOKIE_NAME`). */
export const SESSION_COOKIE = sessionCookieName(process.env);
export const SESSION_DAYS = 30;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(db: Db, userId: number, now = new Date()) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
  return { token, expiresAt };
}

export interface SessionUser {
  id: number;
  username: string;
  role: string;
}

export async function findSessionUser(db: Db, token: string, now = new Date()) {
  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
      betaTester: users.betaTester,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        gt(sessions.expiresAt, now),
        // Compte banni : plus aucune session valable.
        isNull(users.bannedAt),
      ),
    );
  if (!row) return null;
  // Bêta séparée : un compte retiré des testeurs perd l'accès tout de suite.
  if (!canEnterEnv(deployEnv(process.env), row)) return null;
  const user: Omit<typeof row, 'betaTester'> & { betaTester?: boolean } = { ...row };
  delete user.betaTester;
  return user as Omit<typeof row, 'betaTester'>;
}

export async function deleteSession(db: Db, token: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

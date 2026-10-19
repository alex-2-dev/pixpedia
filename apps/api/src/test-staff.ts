import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { adminSessions, type Db } from '@pixpedia/db';

/**
 * Tests : session du dashboard admin déjà passée par la double authentification (le parcours
 * complet, mot de passe puis TOTP, est testé dans `admin-security.int.test.ts`). Renvoie le
 * cookie à ajouter à celui du jeu. Le code récent (actions sensibles) reste valable pendant
 * tout le test, quelle que soit l'horloge de l'app.
 */
export async function staffCookie(db: Db, userId: number, now = new Date()): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await db.insert(adminSessions).values({
    tokenHash: createHash('sha256').update(token).digest('hex'),
    userId,
    createdAt: now,
    expiresAt: new Date('2999-01-01'),
    verifiedAt: now,
    reauthAt: new Date('2999-01-01'),
  });
  return `pixpedia_admin=${token}`;
}

export async function staffCookieByName(db: Db, username: string): Promise<string> {
  const { rows } = await db.execute<{ id: number }>(
    sql`select id from users where username = ${username}`,
  );
  return staffCookie(db, rows[0]!.id);
}

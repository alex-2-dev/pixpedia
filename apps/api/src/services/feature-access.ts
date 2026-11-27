import { eq, sql } from 'drizzle-orm';
import { users, type Db, type Settings } from '@pixpedia/db';
import type { FeatureFlag } from '@pixpedia/shared';

type Exec = Pick<Db, 'execute'>;

/**
 * Un lot est-il ouvert pour ce joueur ? Oui s'il est ouvert à tous, ou si le joueur est admin
 * (les admins testent avant les joueurs, comme `requireFlag` et `useFeature`).
 */
export async function featureFor(
  db: Pick<Db, 'select'>,
  settings: Settings,
  userId: number | null | undefined,
  flag: FeatureFlag,
): Promise<boolean> {
  if ((await settings.flags())[flag]) return true;
  if (!userId) return false;
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return u?.role === 'admin';
}

/** Le joueur est-il admin (aperçu des pubs en prod avant la configuration Google) ? */
export async function isAdmin(db: Pick<Db, 'select'>, userId: number): Promise<boolean> {
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return u?.role === 'admin';
}

/** Même règle, dans une transaction sans `settings` (lecture directe de `feature_flags`). */
export async function featureForTx(tx: Exec, userId: number, flag: FeatureFlag): Promise<boolean> {
  const { rows } = await tx.execute<{ on: boolean }>(sql`
    select coalesce((select enabled from feature_flags where key = ${flag}), false)
        or coalesce((select role = 'admin' from users where id = ${userId}), false) as on
  `);
  return !!rows[0]?.on;
}

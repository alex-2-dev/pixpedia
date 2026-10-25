import { sql } from 'drizzle-orm';
import { preregPurgeAfter } from '@pixpedia/shared';
import type { Db } from './client';
import type { Settings } from './settings';

/**
 * RGPD (retours D1) : pré-inscriptions jamais confirmées effacées après 30 jours ; celles sans
 * compte, `purgeMonths` mois après l'ouverture du jeu. Job `preregistration-purge`, chaque nuit.
 */
export async function purgePreregistrations(db: Db, settings: Settings, now: Date, dryRun = false) {
  const cfg = (await settings.economy(null)).preregistration;
  const after = preregPurgeAfter(cfg);
  const where = sql`
    (confirmed_at is null and created_at < ${now.toISOString()}::timestamptz - interval '30 days')
    or (user_id is null and ${after ? sql`${now.toISOString()}::timestamptz >= ${after.toISOString()}::timestamptz` : sql`false`})
  `;
  if (dryRun) {
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from preregistrations where ${where}`,
    );
    return { toDelete: rows[0]!.n };
  }
  const { rowCount } = await db.execute(sql`delete from preregistrations where ${where}`);
  return { deleted: rowCount ?? 0 };
}

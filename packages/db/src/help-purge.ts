import { sql } from 'drizzle-orm';
import type { Db } from './client';

/**
 * Questions posées à Pix (« Demande à Pix ») effacées après 30 jours : la politique de
 * confidentialité promet des journaux de 30 jours au plus. Les fiches, elles, restent.
 */
export async function purgeHelpQueries(db: Db, now: Date, dryRun = false) {
  const where = sql`created_at < ${now.toISOString()}::timestamptz - interval '30 days'`;
  if (dryRun) {
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from help_queries where ${where}`,
    );
    return { deleted: 0, wouldDelete: rows[0]!.n };
  }
  const { rows } = await db.execute(sql`delete from help_queries where ${where} returning id`);
  return { deleted: rows.length };
}

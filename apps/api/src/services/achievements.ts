import { sql } from 'drizzle-orm';
import { currencyLedger, userAchievements, users, type Db, type Settings } from '@pixpedia/db';
import { achievementView, newAchievements } from '@pixpedia/shared';
import { notify, playerStats } from './community';

/**
 * Succès (lot 6, `FEATURE_TRADES`, §5.8) : paliers permanents calculés depuis les statistiques
 * du joueur, vérifiés après les actions qui les font avancer (révélation, forge, échange, ami,
 * duel) et à l'ouverture de la page. Un palier atteint rapporte ses éclats une seule fois.
 */
export async function checkAchievements(db: Db, settings: Settings, userId: number, now: Date) {
  if (!(await settings.flags()).FEATURE_TRADES) return [];
  const cfg = (await settings.economy(null)).achievements;
  const stats = await playerStats(db, userId);
  const { rows } = await db.execute<{ metric: string; tier: number }>(
    sql`select metric, tier from user_achievements where user_id = ${userId}`,
  );
  const fresh = newAchievements(cfg, stats, new Set(rows.map((r) => `${r.metric}:${r.tier}`)));
  if (!fresh.length) return [];
  return db.transaction(async (tx) => {
    // `on conflict` : deux vérifications en même temps ne versent jamais deux fois.
    const inserted = await tx
      .insert(userAchievements)
      .values(
        fresh.map((f) => ({
          userId,
          metric: f.metric,
          tier: f.tier,
          shards: f.shards,
          achievedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning();
    const shards = inserted.reduce((a, r) => a + r.shards, 0);
    if (shards > 0) {
      await tx
        .update(users)
        .set({ shards: sql`${users.shards} + ${shards}` })
        .where(sql`${users.id} = ${userId}`);
      await tx
        .insert(currencyLedger)
        .values({ userId, currency: 'shards', delta: shards, reason: 'achievement' });
    }
    const done = fresh.filter((f) =>
      inserted.some((r) => r.metric === f.metric && r.tier === f.tier),
    );
    for (const f of done) {
      await notify(tx, userId, 'achievement', { label: f.label, shards: f.shards }, now);
    }
    return done;
  });
}

/** Vérification après une action : jamais d'erreur renvoyée au joueur pour un succès. */
export function checkAchievementsLater(
  db: Db,
  settings: Settings,
  userId: number,
  now: Date,
  log: (err: unknown) => void,
) {
  const run = checkAchievements(db, settings, userId, now)
    .catch(log)
    .finally(() => running.delete(run));
  running.add(run);
}

const running = new Set<Promise<unknown>>();
/** Attend les vérifications en cours (tests, arrêt du serveur). */
export async function settleAchievements() {
  await Promise.all([...running]);
}

/** Page Succès : chaque mesure, ses paliers (atteints avec leur date), le prochain à viser. */
export async function achievementsOf(db: Db, settings: Settings, userId: number, now: Date) {
  await checkAchievements(db, settings, userId, now);
  const cfg = (await settings.economy(null)).achievements;
  const stats = await playerStats(db, userId);
  const { rows } = await db.execute<{ metric: string; tier: number; achieved_at: Date }>(
    sql`select metric, tier, achieved_at from user_achievements where user_id = ${userId}`,
  );
  const at = new Map(rows.map((r) => [`${r.metric}:${r.tier}`, r.achieved_at]));
  const view = achievementView(cfg, stats).map((m) => ({
    ...m,
    tiers: m.tiers.map((t) => ({ ...t, achievedAt: at.get(`${m.metric}:${t.tier}`) ?? null })),
  }));
  const total = view.reduce((a, m) => a + m.tiers.length, 0);
  const done = view.reduce((a, m) => a + m.tiers.filter((t) => t.done).length, 0);
  return { done, total, metrics: view };
}

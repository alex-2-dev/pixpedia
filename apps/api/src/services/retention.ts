import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import { loginStreak, parisDayKey, streakReward } from '@pixpedia/shared';
import type { EconomyRules } from './economy';
import { featureForTx } from './feature-access';

type Exec = Pick<Db, 'execute'>;

/** Jours de connexion récents (heure de Paris), du plus récent au plus ancien. */
async function loginDays(db: Exec, userId: number): Promise<string[]> {
  const { rows } = await db.execute<{ day: string }>(sql`
    select day::text as day from daily_logins where user_id = ${userId}
    order by day desc limit 120
  `);
  return rows.map((r) => r.day);
}

/**
 * Série de connexion (01/11, `FEATURE_LOGIN_STREAK`) : longueur, cadeau du jour et prochain
 * cadeau, pour l'accueil. `null` si le lot est fermé pour ce joueur.
 */
export async function streakStatus(db: Exec, userId: number, rules: EconomyRules, now: Date) {
  if (!rules.enabled || !(await featureForTx(db, userId, 'FEATURE_LOGIN_STREAK'))) return null;
  const days = loginStreak(await loginDays(db, userId), parisDayKey(now));
  const r = streakReward(rules.config.streak, days);
  return { days, today: r.today, next: r.next, inDays: r.inDays };
}

/**
 * Cadeau de série, versé à la connexion du jour (dans la transaction de `claimDailyLogin`) :
 * éclats tout de suite, packs de saison par la file des récompenses (versés quand une saison
 * joue). Une seule fois par jour (`reason` unique).
 */
export async function claimStreakReward(
  tx: Exec,
  userId: number,
  rules: EconomyRules,
  now: Date,
): Promise<{ days: number; shards: number; seasonPacks: number } | null> {
  if (!(await featureForTx(tx, userId, 'FEATURE_LOGIN_STREAK'))) return null;
  const today = parisDayKey(now);
  const days = loginStreak(await loginDays(tx, userId), today);
  const reward = streakReward(rules.config.streak, days).today;
  if (!reward) return { days, shards: 0, seasonPacks: 0 };
  if (reward.shards) {
    await tx.execute(sql`update users set shards = shards + ${reward.shards} where id = ${userId}`);
    await tx.execute(sql`
      insert into currency_ledger (user_id, currency, delta, reason)
      values (${userId}, 'shards', ${reward.shards}, 'login_streak')
    `);
  }
  if (reward.seasonPacks) {
    await tx.execute(sql`
      insert into user_rewards (user_id, kind, amount, reason)
      values (${userId}, 'season_packs', ${reward.seasonPacks}, ${`streak:${today}`})
      on conflict do nothing
    `);
  }
  return { days, shards: reward.shards, seasonPacks: reward.seasonPacks };
}

/**
 * Stock maximum de packs classiques du joueur : la base, plus le bonus de la saison précédente
 * finie en Or (+1) ou en Or rapide (+2) (01/11, `FEATURE_GOLD_STOCK`).
 */
export async function packMaxFor(
  db: Exec,
  userId: number,
  base: number,
  rules: EconomyRules,
  now: Date,
): Promise<number> {
  if (!(await featureForTx(db, userId, 'FEATURE_GOLD_STOCK'))) return base;
  const { rows } = await db.execute<{ tier: string }>(sql`
    select c.tier from season_tier_claims c
    where c.user_id = ${userId} and c.tier in ('gold', 'goldFast')
      and c.season_id = (
        select id from seasons
        where coalesce(play_ends_at, ends_at) is not null
          and coalesce(play_ends_at, ends_at) <= ${now.toISOString()}::timestamptz
        order by coalesce(play_ends_at, ends_at) desc limit 1
      )
  `);
  const bonus = rules.config['stock.seasonBonus'];
  const tiers = new Set(rows.map((r) => r.tier));
  return base + (tiers.has('goldFast') ? bonus.goldFast : tiers.has('gold') ? bonus.gold : 0);
}

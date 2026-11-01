import { sql } from 'drizzle-orm';
import type { Db, Settings } from '@pixpedia/db';
import {
  ECONOMY_DEFAULTS,
  FIRST_WEEK_GIFT,
  parisDayKey,
  parisDaysBetween,
  resolveFlags,
  type FeatureFlags,
  SHARDS_PER_DUPLICATE,
  parisWeekKey,
  type EconomyConfig,
  type Rarity,
} from '@pixpedia/shared';

import { claimStreakReward } from './retention';
import { seasonContext, type SeasonContext } from './season';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Règles d'économie en vigueur (lot 2) : celles d'`economy_config` quand `FEATURE_ECONOMY` est
 * ouvert, sinon les règles d'avant (ancien barème, pas de plafond, boutique sans limite).
 */
export interface EconomyRules {
  enabled: boolean;
  config: EconomyConfig;
  /** Drapeaux des lots : les missions d'un lot pas encore ouvert ne sont pas proposées. */
  flags: FeatureFlags;
  /** Saison en cours (lot ouvert) : XP du passe, missions de saison. */
  season: SeasonContext | null;
  /** Réglages des clans si le lot Communauté est ouvert (objectifs de la semaine), sinon `null`. */
  clans: EconomyConfig['clans'] | null;
}

/** Économie coupée : règles d'avant le lot 2 (valeur par défaut des services). */
export const ECONOMY_OFF: EconomyRules = {
  enabled: false,
  config: ECONOMY_DEFAULTS,
  flags: resolveFlags([]),
  season: null,
  clans: null,
};

export async function economyRules(settings: Settings, db: Db, now: Date): Promise<EconomyRules> {
  const flags = await settings.flags();
  const enabled = flags.FEATURE_ECONOMY;
  return {
    enabled,
    config: enabled ? await settings.economy(null) : ECONOMY_DEFAULTS,
    flags,
    season: await seasonContext(db, settings, now),
    clans: flags.FEATURE_COMMUNITY ? (await settings.economy(null)).clans : null,
  };
}

/** Éclats d'un doublon recyclé. */
export function recycleUnit(rules: EconomyRules, rarity: Rarity): number {
  return rules.enabled
    ? rules.config['recycle.shardsPerDuplicate'][rarity]
    : SHARDS_PER_DUPLICATE[rarity];
}

export interface RecycleAllowance {
  week: string;
  earned: number;
  /** `null` : pas de plafond (économie coupée). */
  cap: number | null;
}

/** Recyclage de la semaine (ligne verrouillée jusqu'à la fin de la transaction). */
export async function lockRecycleWeek(
  tx: Tx | Db,
  userId: number,
  rules: EconomyRules,
  now: Date,
): Promise<RecycleAllowance> {
  const week = parisWeekKey(now);
  await tx.execute(sql`
    insert into recycle_weekly (user_id, week) values (${userId}, ${week}) on conflict do nothing
  `);
  const { rows } = await tx.execute<{ earned: number }>(sql`
    select earned from recycle_weekly where user_id = ${userId} and week = ${week} for update
  `);
  return {
    week,
    earned: rows[0]?.earned ?? 0,
    cap: rules.enabled ? rules.config['recycle.weeklyCap'] : null,
  };
}

/** Exemplaires recyclables sans dépasser le plafond (tous si pas de plafond). */
export function copiesWithinCap(allowance: RecycleAllowance, unit: number, wanted: number): number {
  if (allowance.cap === null || unit <= 0) return wanted;
  return Math.max(0, Math.min(wanted, Math.floor((allowance.cap - allowance.earned) / unit)));
}

export async function addRecycled(
  tx: Tx,
  userId: number,
  allowance: RecycleAllowance,
  value: number,
): Promise<void> {
  allowance.earned += value;
  await tx.execute(sql`
    update recycle_weekly set earned = earned + ${value}
    where user_id = ${userId} and week = ${allowance.week}
  `);
}

/**
 * Packs payés en éclats cette semaine (boutique et pack standard en plus), limite
 * `shop.weeklyLimit` (spec §26.6). Compte le pack demandé, ou refuse s'il n'y a plus de place.
 */
export async function takeShopSlot(
  tx: Tx,
  userId: number,
  rules: EconomyRules,
  now: Date,
): Promise<void> {
  if (!rules.enabled) return;
  const week = parisWeekKey(now);
  const { rows } = await tx.execute<{ packs: number }>(sql`
    insert into shop_weekly (user_id, week, packs) values (${userId}, ${week}, 1)
    on conflict (user_id, week) do update set packs = shop_weekly.packs + 1
    returning packs
  `);
  if (rows[0]!.packs > rules.config['shop.weeklyLimit']) {
    throw new ShopLimitError();
  }
}

/** Limite atteinte : la transaction est annulée (le compteur n'augmente pas). */
export class ShopLimitError extends Error {
  readonly status = 409;
  readonly code = 'shop_weekly_limit';
}

export async function shopWeekUsage(
  db: Db,
  userId: number,
  rules: EconomyRules,
  now: Date,
): Promise<{ packs: number; limit: number } | null> {
  if (!rules.enabled) return null;
  const { rows } = await db.execute<{ packs: number }>(sql`
    select packs from shop_weekly where user_id = ${userId} and week = ${parisWeekKey(now)}
  `);
  return { packs: rows[0]?.packs ?? 0, limit: rules.config['shop.weeklyLimit'] };
}

/**
 * Connexion quotidienne (spec §26.6, §26.10) : éclats versés une fois par jour de Paris, plus
 * pendant les 7 premiers jours du compte. Renvoie les éclats versés, `null` si déjà fait.
 */
export async function claimDailyLogin(
  db: Db,
  userId: number,
  createdAt: Date,
  rules: EconomyRules,
  now: Date,
): Promise<{
  amount: number;
  streak: Awaited<ReturnType<typeof claimStreakReward>>;
} | null> {
  if (!rules.enabled) return null;
  const daily = rules.config['shards.daily'];
  const accountDay = parisDaysBetween(createdAt, now);
  const amount = accountDay < daily.firstWeekDays ? daily.firstWeek : daily.normal;
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ shards: number }>(sql`
      insert into daily_logins (user_id, day, shards) values (${userId}, ${parisDayKey(now)}, ${amount})
      on conflict do nothing returning shards
    `);
    if (!rows.length) return null;
    // Cadeau de la 1re semaine (§26.10), à la 1re connexion à partir du 7e jour : en attente
    // des saisons (lot 3), qui versent les packs de saison.
    if (accountDay >= FIRST_WEEK_GIFT.fromDay) {
      await tx.execute(sql`
        insert into user_rewards (user_id, kind, amount, reason)
        values (${userId}, ${FIRST_WEEK_GIFT.kind}, ${FIRST_WEEK_GIFT.amount}, 'first_week')
        on conflict do nothing
      `);
    }
    await tx.execute(sql`update users set shards = shards + ${amount} where id = ${userId}`);
    await tx.execute(sql`
      insert into currency_ledger (user_id, currency, delta, reason) values (${userId}, 'shards', ${amount}, 'daily_login')
    `);
    // Série de connexion (01/11) : cadeau du jour de série, s'il y en a un.
    const streak = await claimStreakReward(tx, userId, rules, now);
    return { amount, streak };
  });
}

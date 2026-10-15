import { sql } from 'drizzle-orm';
import type { Db, Settings } from '@pixpedia/db';
import {
  ECONOMY_DEFAULTS,
  SHARDS_PER_DUPLICATE,
  parisWeekKey,
  type EconomyConfig,
  type Rarity,
} from '@pixpedia/shared';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Règles d'économie en vigueur (lot 2) : celles d'`economy_config` quand `FEATURE_ECONOMY` est
 * ouvert, sinon les règles d'avant (ancien barème, pas de plafond, boutique sans limite).
 */
export interface EconomyRules {
  enabled: boolean;
  config: EconomyConfig;
}

/** Économie coupée : règles d'avant le lot 2 (valeur par défaut des services). */
export const ECONOMY_OFF: EconomyRules = { enabled: false, config: ECONOMY_DEFAULTS };

export async function economyRules(settings: Settings): Promise<EconomyRules> {
  const enabled = (await settings.flags()).FEATURE_ECONOMY;
  return { enabled, config: enabled ? await settings.economy(null) : ECONOMY_DEFAULTS };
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

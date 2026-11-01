import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import {
  discountedCost,
  parisDayKey,
  shopRotation,
  startOfParisWeek,
  type ShopRotation,
} from '@pixpedia/shared';
import type { EconomyRules } from './economy';

/**
 * Sélection de la boutique en ce moment (`FEATURE_SHOP_ROTATION`) : packs de la semaine
 * (lundi, heure de Paris) et packs du jour (minuit), la même pour tous les joueurs.
 */
export async function currentRotation(
  db: Pick<Db, 'execute'>,
  rules: EconomyRules,
  now: Date,
): Promise<
  ShopRotation & {
    weekKey: string;
    dayKey: string;
    /** Prix remisé de chaque pack du jour. */
    dailyCost: Record<string, number>;
  }
> {
  const { rows } = await db.execute<{ code: string; category: string; cost: number }>(sql`
    select code, category, cost from pack_types where is_active and filter ? 'set' order by code
  `);
  const weekKey = parisDayKey(startOfParisWeek(now));
  const dayKey = parisDayKey(now);
  const rot = shopRotation(rows, weekKey, dayKey, rules.config['shop.rotation']);
  const dailyCost = Object.fromEntries(
    rot.daily.map((d) => [
      d.code,
      discountedCost(rows.find((r) => r.code === d.code)!.cost, d.discount),
    ]),
  );
  return { weekKey, dayKey, ...rot, dailyCost };
}

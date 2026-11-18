/**
 * Taux de drop observés comparés aux taux attendus (dashboard, Économie → Taux de drop),
 * à partir des agrégats de `pack_draw_log`. Fonctions pures.
 */
import { chiSquare } from './audit-stats';
import { RARITY_KEYS, type Rarity } from './constants';
import type { EconomyConfig } from './economy';

export interface DropRatesInput {
  category: string;
  packs: number;
  /** Ouvertures à règle spéciale (premier pack, anti-doublon), comptées à part. */
  ruled: number;
  /** Versions de taux différentes vues sur la période. */
  versions: number;
  observed: Partial<Record<Rarity, number>>;
  expected: Partial<Record<Rarity, number>>;
}

export interface DropRatesRow {
  category: string;
  packs: number;
  ruled: number;
  versions: number;
  cards: number;
  rarities: {
    rarity: Rarity;
    observed: number;
    expected: number;
    /** Taux en %, et écart observé − attendu en points. */
    observedPct: number;
    expectedPct: number;
    gapPoints: number;
  }[];
  chi2: { stat: number; df: number; p: number };
  /** Plus grand écart en points (valeur absolue). */
  maxGap: number;
  alert: boolean;
}

export function dropRatesReport(
  inputs: readonly DropRatesInput[],
  rule: EconomyConfig['drops.alert'],
): { rows: DropRatesRow[]; alerts: number } {
  const rows = inputs.map((i): DropRatesRow => {
    const cards = RARITY_KEYS.reduce((a, r) => a + (i.observed[r] ?? 0), 0);
    const rarities = RARITY_KEYS.map((rarity) => {
      const observed = i.observed[rarity] ?? 0;
      const expected = i.expected[rarity] ?? 0;
      const observedPct = cards ? (observed / cards) * 100 : 0;
      const expectedPct = cards ? (expected / cards) * 100 : 0;
      return {
        rarity,
        observed,
        expected,
        observedPct,
        expectedPct,
        gapPoints: observedPct - expectedPct,
      };
    });
    const chi2 = chiSquare(
      rarities.map((r) => r.observed),
      rarities.map((r) => r.expected),
    );
    const maxGap = Math.max(0, ...rarities.map((r) => Math.abs(r.gapPoints)));
    const alert = cards >= rule.minCards && maxGap > rule.gapPoints && chi2.p < rule.maxP;
    return { ...i, cards, rarities, chi2, maxGap, alert };
  });
  return { rows, alerts: rows.filter((r) => r.alert).length };
}

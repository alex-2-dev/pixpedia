import { RARITY_KEYS, type Rarity } from './constants';
import type { SlotOdds } from './packs';

export interface DropRow {
  /** Famille de pack : `standard`, `season`, `shop`, `combat`… */
  category: string;
  rarity: Rarity;
  n: number;
}

export interface DropStats {
  category: string;
  /** Cartes tirées dans cette famille de packs. */
  total: number;
  rarities: {
    rarity: Rarity;
    n: number;
    /** Part réelle (%) et taux attendu (%, `null` si inconnu). */
    pct: number;
    expected: number | null;
  }[];
}

/** Taux attendu par carte (%) : moyenne des emplacements du pack. */
export function averageOdds(slots: readonly SlotOdds[]): Record<Rarity, number> {
  const out = Object.fromEntries(RARITY_KEYS.map((r) => [r, 0])) as Record<Rarity, number>;
  if (!slots.length) return out;
  for (const r of RARITY_KEYS) {
    out[r] = slots.reduce((a, s) => a + (s[r] ?? 0), 0) / slots.length;
  }
  return out;
}

/**
 * Taux de drop d'un joueur par famille de packs (fiche joueur du dashboard) : cartes tirées par
 * rareté, part réelle et taux attendu. La garantie (pitié, Hall of Fame garanti) et les packs à
 * carte imposée écartent un peu le réel de l'attendu ; sur peu de cartes, l'écart ne veut rien dire.
 */
export function dropStats(
  rows: readonly DropRow[],
  expected: Partial<Record<string, Record<Rarity, number>>>,
): DropStats[] {
  const categories = [...new Set(rows.map((r) => r.category))];
  return categories.map((category) => {
    const mine = rows.filter((r) => r.category === category);
    const total = mine.reduce((a, r) => a + r.n, 0);
    const odds = expected[category];
    return {
      category,
      total,
      rarities: RARITY_KEYS.map((rarity) => {
        const n = mine.filter((r) => r.rarity === rarity).reduce((a, r) => a + r.n, 0);
        return {
          rarity,
          n,
          pct: total ? (n / total) * 100 : 0,
          expected: odds ? odds[rarity] : null,
        };
      }),
    };
  });
}

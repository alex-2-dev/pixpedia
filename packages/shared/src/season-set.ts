import { RARITY_KEYS, type Rarity } from './constants';

/**
 * Générateur de set de saison (spec §26.3, planificateur §26.3 quinquies). Version « best-of »
 * (PRESS START) : les jeux connus les plus prestigieux, avec des quotas par époque et un
 * plafond par franchise ; la rareté se calcule face aux jeux de la même époque (validé le
 * 15/10/2026), dans la répartition de `seasonSet.distribution`.
 */

export interface SetCandidate {
  cardId: number;
  year: number;
  /** Score de prestige de la carte (`cards.score_at_print`). */
  score: number;
  /** Franchise principale (plus petit id IGDB), `null` sans franchise. */
  franchiseId: number | null;
}

export interface EraQuota {
  label: string;
  /** Années incluses ; `null` = sans borne. */
  from: number | null;
  to: number | null;
  count: number;
}

export interface BestOfRules {
  generator: 'best-of';
  eras: EraQuota[];
  /** Jeux au plus par franchise. */
  franchiseCap: number;
}

export const PRESS_START_RULES: BestOfRules = {
  generator: 'best-of',
  eras: [
    { label: 'avant 1990', from: null, to: 1989, count: 30 },
    { label: 'années 90', from: 1990, to: 1999, count: 70 },
    { label: 'années 2000', from: 2000, to: 2009, count: 80 },
    { label: 'années 2010', from: 2010, to: 2019, count: 100 },
    { label: 'années 2020', from: 2020, to: null, count: 48 },
  ],
  franchiseCap: 2,
};

export interface SetEntry {
  cardId: number;
  /** Numéro dans le set (1..n), par rareté décroissante puis prestige. */
  number: number;
  rarity: Rarity;
  era: string;
}

const inEra = (year: number, e: EraQuota) =>
  (e.from === null || year >= e.from) && (e.to === null || year <= e.to);

export function generateBestOfSet(
  candidates: readonly SetCandidate[],
  rules: BestOfRules,
  distribution: Record<Rarity, number>,
): SetEntry[] {
  // Plafond par franchise, sur tout le set : les meilleurs jeux de chaque franchise.
  const sorted = [...candidates].sort((a, b) => b.score - a.score || a.cardId - b.cardId);
  const perFranchise = new Map<number, number>();
  const capped = sorted.filter((c) => {
    if (c.franchiseId === null) return true;
    const n = perFranchise.get(c.franchiseId) ?? 0;
    if (n >= rules.franchiseCap) return false;
    perFranchise.set(c.franchiseId, n + 1);
    return true;
  });

  // Quotas d'époque, puis place relative dans l'époque (0 = le meilleur de son époque).
  const picked: { c: SetCandidate; era: string; place: number }[] = [];
  for (const era of rules.eras) {
    const list = capped.filter((c) => inEra(c.year, era)).slice(0, era.count);
    list.forEach((c, i) => picked.push({ c, era: era.label, place: i / list.length }));
  }
  picked.sort((a, b) => a.place - b.place || b.c.score - a.c.score || a.c.cardId - b.c.cardId);

  // Rareté par rang relatif : 8 Hall of Fame, 20 Boss finals… (du plus rare au plus commun).
  const order = [...RARITY_KEYS].reverse();
  const out: SetEntry[] = [];
  let i = 0;
  for (const rarity of order) {
    for (let k = 0; k < distribution[rarity] && i < picked.length; k++, i++) {
      out.push({ cardId: picked[i]!.c.cardId, number: 0, rarity, era: picked[i]!.era });
    }
  }
  return out.map((e, n) => ({ ...e, number: n + 1 }));
}

/** Classement de duel (§23.3) : Elo caché, rangs visibles par paliers. */

/** Variation Elo de A contre B (`score` : 1 victoire, 0,5 nul, 0 défaite), arrondie. */
export function eloDelta(ratingA: number, ratingB: number, score: number, k: number): number {
  const expected = 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
  return Math.round(k * (score - expected));
}

export interface DuelRank {
  key: string;
  label: string;
  min: number;
}

/** Rang visible d'une cotation : le plus haut palier atteint. */
export function rankOf(rating: number, ranks: readonly DuelRank[]): { key: string; label: string } {
  const r = [...ranks].sort((a, b) => b.min - a.min).find((x) => rating >= x.min) ?? ranks[0]!;
  return { key: r.key, label: r.label };
}

/** Cote de départ d'une nouvelle saison : retour partiel vers le départ (§23.3). */
export function softResetRating(previous: number | null, start: number, softReset: number): number {
  return previous === null ? start : start + Math.round((previous - start) * softReset);
}

/** Récompense de fin de saison pour le meilleur rang atteint (`peak`), ou `null`. */
export function duelSeasonReward<T extends { rank: string }>(
  peak: number,
  ranks: readonly DuelRank[],
  rewards: readonly T[],
): T | null {
  const reached = rankOf(peak, ranks).key;
  return rewards.find((r) => r.rank === reached) ?? null;
}

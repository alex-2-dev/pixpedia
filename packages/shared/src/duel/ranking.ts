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

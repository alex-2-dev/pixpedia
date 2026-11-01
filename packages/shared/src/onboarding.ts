/**
 * 7 premiers jours (spec §26.10) : franchise favorite choisie à l'inscription (le 1er pack en
 * contient un jeu, son set est épinglé à l'accueil), cadeau de la 1re semaine.
 */
/** `title` : texte du titre des jeux phares, pour choisir la jaquette (pas Smash Bros). */
export const FAVORITE_FRANCHISES = [
  { slug: 'the-legend-of-zelda', label: 'Zelda', title: 'Zelda' },
  { slug: 'mario', label: 'Mario', title: 'Mario' },
  { slug: 'pokemon', label: 'Pokémon', title: 'Pokémon' },
  { slug: 'final-fantasy', label: 'Final Fantasy', title: 'Final Fantasy' },
  { slug: 'sonic-the-hedgehog', label: 'Sonic', title: 'Sonic' },
  { slug: 'grand-theft-auto', label: 'GTA', title: 'Grand Theft Auto' },
  { slug: 'call-of-duty', label: 'Call of Duty', title: 'Call of Duty' },
  { slug: 'street-fighter', label: 'Street Fighter', title: 'Street Fighter' },
] as const;

export type FavoriteFranchiseSlug = (typeof FAVORITE_FRANCHISES)[number]['slug'];

export function isFavoriteFranchise(slug: string): slug is FavoriteFranchiseSlug {
  return FAVORITE_FRANCHISES.some((f) => f.slug === slug);
}

/** Durée de l'accueil des nouveaux joueurs, en jours (jour de l'inscription = jour 0). */
export const FIRST_WEEK_DAYS = 7;

/** Cadeau de la 1re semaine : 2 packs de saison bonus, versé à partir du 7e jour. */
export const FIRST_WEEK_GIFT = { kind: 'season_packs', amount: 2, fromDay: 6 } as const;

/**
 * Tirage pondéré, pour une rareté déjà tirée (franchise favorite ×2, souhaits ×1,5 ; 01/11) :
 * chaque carte du pool vaut 2 cases ; une carte boostée de poids `w` en gagne `(w − 1) × 2` de
 * plus (poids cumulés : franchise et souhait = ×3). `roll` est tiré uniformément dans
 * [1, `boostedSlots`]. Les taux de rareté ne changent pas.
 */
export interface DrawBoost {
  cardId: number;
  weight: number;
}

const extraOf = (w: number) => Math.max(0, Math.round((w - 1) * 2));

export function boostedSlots(n: number, boosts: readonly DrawBoost[]): number {
  if (n <= 0) return 0;
  return 2 * n + boosts.reduce((a, b) => a + extraOf(b.weight), 0);
}

export function boostedPick(
  roll: number,
  n: number,
  boosts: readonly DrawBoost[],
): { poolIdx: number } | { cardId: number } {
  if (roll <= 2 * n) return { poolIdx: Math.ceil(roll / 2) };
  let r = roll - 2 * n;
  for (const b of boosts) {
    r -= extraOf(b.weight);
    if (r <= 0) return { cardId: b.cardId };
  }
  return { poolIdx: n };
}

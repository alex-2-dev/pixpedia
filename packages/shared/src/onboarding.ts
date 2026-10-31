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
 * Tirage pondéré par la franchise favorite (retours du 31/10), pour une rareté déjà tirée :
 * `roll` est un entier tiré uniformément dans [1, `favoriteSlots(n, favorites, weight)`]. Les
 * `n` premières valeurs désignent la case `roll` du pool ; les suivantes, une carte de la
 * franchise. Chaque carte de la franchise a ainsi `weight` fois plus de chances qu'une autre
 * carte de la même rareté ; les taux de rareté ne changent pas.
 */
export function favoriteSlots(n: number, favorites: readonly number[], weight: number): number {
  if (n <= 0) return 0;
  return n + Math.max(0, weight - 1) * favorites.length;
}

export function favoritePick(
  roll: number,
  n: number,
  favorites: readonly number[],
): { poolIdx: number } | { cardId: number } {
  return roll <= n ? { poolIdx: roll } : { cardId: favorites[(roll - n - 1) % favorites.length]! };
}

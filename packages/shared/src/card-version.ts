import type { Rarity } from './constants';

/**
 * Version d'une carte (spec §26.3) : la version classique, ou sa version Saison, qui a la
 * rareté du set de **sa** saison (`season_cards.rarity`, figée à la création de la saison).
 * Les stats ne changent pas. Une saison passée garde sa rareté de saison pour toujours.
 */
export interface SeasonRarity {
  seasonId: number;
  rarity: Rarity;
}

/** Rareté affichée d'un exemplaire : celle du set de sa saison, sinon la rareté classique. */
export function effectiveRarity(
  copy: { seasonId?: number | null },
  classic: Rarity,
  seasonRarities: readonly SeasonRarity[],
): Rarity {
  if (!copy.seasonId) return classic;
  return seasonRarities.find((s) => s.seasonId === copy.seasonId)?.rarity ?? classic;
}

/** Paramètre `?version=` de la fiche : `classic` ou le code d'une saison (« S0 », « S1 »…). */
export type CardVersionKey = 'classic' | `S${number}`;

export function parseCardVersion(value: string | null | undefined): CardVersionKey {
  return value && /^S\d{1,3}$/.test(value) ? (value as CardVersionKey) : 'classic';
}

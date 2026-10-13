import type { SetType } from './progression';

/**
 * Boutique d'éclats (spec §5.5) : un pack thématique par set assez grand, créé à chaque calcul
 * de série. Seuil en cartes tirables : en dessous, on retomberait toujours sur les mêmes cartes ;
 * plus haut pour les studios et éditeurs, qui sont des milliers.
 */
export const SHOP_MIN_CARDS: Record<SetType, number> = {
  decade: 30,
  year: 30,
  genre: 30,
  theme: 30,
  platform: 30,
  franchise: 50,
  developer: 80,
  publisher: 150,
};

/** Rayons de la boutique, dans l'ordre d'affichage. */
export const SHOP_CATEGORIES: { label: string; types: SetType[] }[] = [
  { label: 'Époques', types: ['decade', 'year'] },
  { label: 'Genres', types: ['genre'] },
  { label: 'Thèmes', types: ['theme'] },
  { label: 'Plateformes', types: ['platform'] },
  { label: 'Franchises', types: ['franchise'] },
  { label: 'Studios', types: ['developer', 'publisher'] },
];

/**
 * Prix en éclats selon la taille du set (option B) : un grand set, moins ciblé, coûte moins
 * cher ; un petit set (franchise, studio) vise précisément ce qui manque.
 */
export function thematicPackCost(cards: number): number {
  if (cards > 1000) return 75;
  if (cards < 200) return 150;
  return 100;
}

/** Code stable d'un pack de set (le même d'une série à l'autre). */
export const setPackCode = (type: SetType, key: string) => `${type}-${key}`;

/** Nombre de packs « À la une ». */
export const FEATURED_COUNT = 6;

/** Semaine (lundi 0 h UTC) : change le rayon « À la une » chaque lundi. */
export function shopWeek(now: Date): number {
  const monday = Date.UTC(1970, 0, 5);
  return Math.floor((now.getTime() - monday) / (7 * 24 * 3600 * 1000));
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Packs à la une cette semaine : tirage stable (le même pour tous les joueurs). */
export function featuredPacks(codes: readonly string[], week: number): string[] {
  return [...codes]
    .sort((a, b) => hash(`${week}:${a}`) - hash(`${week}:${b}`) || a.localeCompare(b))
    .slice(0, FEATURED_COUNT);
}

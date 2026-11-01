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

/** Réglages de la rotation de la boutique (`economy_config`, clé `shop.rotation`). */
export interface ShopRotationRules {
  /** Packs de la semaine, au prix de base, renouvelés chaque lundi (heure de Paris). */
  weekly: number;
  /** Packs du jour, en promo, renouvelés chaque jour à minuit (heure de Paris). */
  daily: number;
  /** Remise des packs du jour, en %, par pas de 5. */
  minDiscount: number;
  maxDiscount: number;
}

export interface ShopRotation {
  weekly: string[];
  daily: { code: string; discount: number }[];
}

/** Prix remisé d'un pack du jour (1 éclat au moins). */
export function discountedCost(cost: number, discount: number): number {
  return Math.max(1, Math.round((cost * (100 - discount)) / 100));
}

/**
 * Boutique en rotation (refonte du 01/11, `FEATURE_SHOP_ROTATION`) : chaque semaine, une
 * sélection de packs au prix de base, un par rayon à tour de rôle pour que tous soient
 * représentés ; chaque jour, quelques autres packs avec une remise entre `minDiscount` et
 * `maxDiscount` %. Tirage stable à partir des clés de semaine et de jour : le même pour tous.
 */
export function shopRotation(
  packs: readonly { code: string; category: string }[],
  weekKey: string,
  dayKey: string,
  rules: ShopRotationRules,
): ShopRotation {
  const byHash = (salt: string) => (a: { code: string }, b: { code: string }) =>
    hash(`${salt}:${a.code}`) - hash(`${salt}:${b.code}`) || a.code.localeCompare(b.code);
  // Semaine : rayons dans un ordre tiré, puis un pack de chaque rayon à tour de rôle.
  const aisles = new Map<string, { code: string }[]>();
  for (const p of [...packs].sort(byHash(`w:${weekKey}`))) {
    aisles.set(p.category, [...(aisles.get(p.category) ?? []), p]);
  }
  const queues = [...aisles.values()];
  const weekly: string[] = [];
  for (
    let round = 0;
    weekly.length < rules.weekly && queues.some((q) => q.length > round);
    round++
  ) {
    for (const q of queues) {
      if (weekly.length >= rules.weekly) break;
      const p = q[round];
      if (p) weekly.push(p.code);
    }
  }
  const steps = Math.max(0, Math.floor((rules.maxDiscount - rules.minDiscount) / 5));
  const daily = packs
    .filter((p) => !weekly.includes(p.code))
    .sort(byHash(`d:${dayKey}`))
    .slice(0, rules.daily)
    .map((p) => ({
      code: p.code,
      discount: rules.minDiscount + (hash(`r:${dayKey}:${p.code}`) % (steps + 1)) * 5,
    }));
  return { weekly, daily };
}

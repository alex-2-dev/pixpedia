import { z } from 'zod';
import { cardLayersOf } from './card-layers';
import type { Rarity } from './constants';

/**
 * Finitions d'un exemplaire possédé (apparence seulement : ni la rareté ni les stats ne changent).
 * - holo, fullart : tirées en pack, indépendamment de la rareté ;
 * - arena (« Édition Arène ») : gagnée gratuitement pendant un événement, toujours liée au compte.
 */
export const FINISHES = ['normal', 'holo', 'fullart', 'arena'] as const;
export type Finish = (typeof FINISHES)[number];

/** Finition d'un exemplaire, en lisant l'ancien nom « full_art » ; inconnue → normale. */
export function normalizeFinish(value: string | null | undefined): Finish {
  if (value === 'full_art') return 'fullart';
  return (FINISHES as readonly string[]).includes(value ?? '') ? (value as Finish) : 'normal';
}

/** Taux de finition d'un pack (probabilité par carte), stockés dans `pack_types.finish_odds`. */
export const finishOddsSchema = z
  .object({ holo: z.number().min(0).max(1), fullart: z.number().min(0).max(1) })
  .refine((o) => o.holo + o.fullart <= 1, { message: 'La somme des taux dépasse 100 %' });
export type FinishOdds = z.infer<typeof finishOddsSchema>;

/** Taux de départ : holo 1 sur 20, full art 1 sur 100. */
export const DEFAULT_FINISH_ODDS: FinishOdds = { holo: 0.05, fullart: 0.01 };

const SCALE = 10_000;

/** Finition tirée à chaque carte d'un pack (jamais Arène, qui ne sort pas des packs). */
export function rollFinish(
  randomInt: (max: number) => number,
  odds: FinishOdds = DEFAULT_FINISH_ODDS,
): Finish {
  const r = randomInt(SCALE);
  const fullart = Math.round(odds.fullart * SCALE);
  const holo = Math.round(odds.holo * SCALE);
  if (r < fullart) return 'fullart';
  if (r < fullart + holo) return 'holo';
  return 'normal';
}

interface Copy {
  finish: Finish;
  isBound: boolean;
}

/**
 * Une Édition Arène ne se recycle jamais. Une carte liée se recycle, mais en éclats liés, qui
 * n'achètent aucun pack (spec §5.6 et §17.4, voir `recycleCurrency`).
 */
export const canRecycle = (c: Copy) => c.finish !== 'arena';
/** Monnaie gagnée en recyclant : une carte liée ne redevient jamais des éclats normaux. */
export const recycleCurrency = (c: Pick<Copy, 'isBound'>) =>
  c.isBound ? ('bound_shards' as const) : ('shards' as const);
/** Échange entre joueurs (V2) : mêmes règles. */
export const canTrade = (c: Copy) => !c.isBound && c.finish !== 'arena';
/** Vente sur le marché (V2) : mêmes règles. */
export const canSell = (c: Copy) => !c.isBound && c.finish !== 'arena';

export type CardBackKind =
  | 'standard'
  | 'boss'
  | 'final'
  | 'hof'
  | 'holo'
  | 'fullart'
  | 'arena'
  | 'vip'
  | 'event'
  | 'season'
  | 'combat';

/**
 * Dos d'une carte, d'après `resolveCardLayers` (card-layers.ts) : Boss et plus gardent toujours
 * le dos de leur rareté ; Starter à Combo suivent la priorité Arène > Full art > Holo > Saison >
 * Combat > VIP / événement > standard. Le dos spécial ne s'affiche que si `special` (jamais
 * pendant l'ouverture de packs, pour ne rien trahir avant la révélation) **et** `discovered` :
 * le joueur possède ou a possédé la carte.
 */
export function getCardBack(
  card: {
    rarity: Rarity;
    finish: Finish;
    variant?: 'normal' | 'vip' | 'event';
    season?: unknown;
    combat?: boolean;
  },
  { special = true, discovered }: { special?: boolean; discovered: boolean },
): CardBackKind {
  if (!special || !discovered) return 'standard';
  return cardLayersOf(card).back;
}

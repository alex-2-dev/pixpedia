import type { Rarity } from '@pixpedia/shared';
import type { CardData } from '../../card/types';

/** Une carte tirée, telle que l'écran d'ouverture la montre. */
export interface OpeningCard {
  card: CardData;
  rarity: Rarity;
  /** Numéro du pack d'origine (1 à N). */
  pack: number;
  isNew: boolean;
}

/**
 * Cartes d'une ouverture, cachées jusqu'à leur révélation (règle anti-fuite) : avant de toucher
 * une carte, l'écran ne connaît que son pack d'origine, jamais sa rareté ni sa finition.
 */
export interface RevealSource {
  /** Identifiant de l'ouverture (ids serveur joints) : sert de clé React à chaque carte. */
  id: string;
  /** Pack d'origine (1 à N) de chaque carte, dans l'ordre de révélation. */
  slots: readonly number[];
  /** Cartes déjà révélées (reprise après un rechargement), aux mêmes index que `slots`. */
  initial: readonly (OpeningCard | undefined)[];
  reveal(index: number): Promise<OpeningCard>;
  revealAll(): Promise<OpeningCard[]>;
}

/** Source locale (démo, tests) : les cartes sont en mémoire, rangées comme le ferait le serveur. */
export function localSource(
  id: string,
  cards: readonly OpeningCard[],
  rank: (r: Rarity) => number,
): RevealSource {
  const ordered = revealOrder(cards, rank);
  return {
    id,
    slots: ordered.map((c) => c.pack),
    initial: [],
    reveal: (i) => Promise.resolve(ordered[i]!),
    revealAll: () => Promise.resolve(ordered),
  };
}

/** `resume` : reprise d'un tirage déjà ouvert (on attend le serveur, sans déchirure). */
export type OpeningPhase = 'resume' | 'idle' | 'tearing' | 'reveal' | 'recap';

/**
 * Pilote de la déchirure. Seul « auto » existe pour l'instant ; la V2 ajoutera
 * « gesture » (glisser le doigt pour déchirer), qui fournira la progression 0 → 1.
 */
export type TearDriver = { kind: 'auto' } | { kind: 'gesture'; progress: number };

/** Durée de la déchirure : 1,75 s pour 1 pack, 0,98 s + 0,38 s par pack suivant (3,26 s pour 7). */
export function tearDurationMs(packCount: number): number {
  return packCount <= 1 ? 1750 : Math.round(980 + (packCount - 1) * 380);
}

/** Ordre de révélation : pack par pack, et dans chaque pack la carte la plus rare en dernier. */
export function revealOrder(
  cards: readonly OpeningCard[],
  rank: (r: Rarity) => number,
): OpeningCard[] {
  return cards
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.pack - b.c.pack || rank(a.c.rarity) - rank(b.c.rarity) || a.i - b.i)
    .map(({ c }) => c);
}

export const RECAP_GAP = 10;
export const RECAP_RATIO = 336 / 240;
const GAP = RECAP_GAP;
const RATIO = RECAP_RATIO;

/**
 * Largeur de carte pour que tout le tirage tienne dans la zone visible : la plus grande
 * possible (180 px au plus). Si même à 72 px ça déborde (7 packs sur téléphone), 4 colonnes
 * et la grille défile verticalement, jamais horizontalement.
 */
export function recapCardWidth(n: number, width: number, height: number): number {
  for (let w = 180; w >= 72; w -= 2) {
    const cols = Math.max(1, Math.floor((width + GAP) / (w + GAP)));
    const rows = Math.ceil(n / cols);
    if (rows * (w * RATIO + GAP) - GAP <= height) return w;
  }
  return Math.max(72, Math.floor((width - 3 * GAP) / 4));
}

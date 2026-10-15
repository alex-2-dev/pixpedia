import type { Rarity } from './constants';
import type { CardBackKind, Finish } from './finishes';

/**
 * Calques d'une carte (spec §23.0 ter, « Superposition rareté et édition », maquette
 * pixpedia-rarete-editions.html).
 *
 * - Starter, Bonus, Combo : l'édition peut remplacer le design et le dos.
 * - Boss, Boss final, Hall of Fame : **la rareté passe devant**. Cadre, ornements et dos restent
 *   ceux de la rareté ; l'édition s'ajoute par-dessus (2ᵉ cadre extérieur, effets dans
 *   l'illustration, badges, emblème au dos). Elle ne retire jamais rien.
 */

/** Finition tirée en pack (apparence) ; l'Arène est une provenance. */
export type CardFinish = 'normal' | 'holo' | 'fullart';
/** D'où vient l'exemplaire : pack classique, saison, duel, événement Arène, variante VIP. */
export type CardProvenance = 'classic' | 'season' | 'combat' | 'arena' | 'vip' | 'event';

/** Design du recto : celui de la rareté, ou un recto d'édition complet (Starter à Combo). */
export type CardFrame = 'rarity' | 'fullart' | 'arena' | 'vip' | 'event';
/** 2ᵉ cadre extérieur : néon (Arène), or (VIP), acier (Combat), vert et ambre (Saison). */
export type EditionRing = 'neon' | 'gold' | 'steel' | 'season';
/** Effets posés dans l'illustration (et teinte du bas de la carte). */
export type EditionOverlay = 'holo' | 'fullart' | 'arena' | 'vip' | 'combat';
/** Badges et bandeaux de l'édition. */
export type EditionBadge = 'holo' | 'fullart' | 'arena' | 'vip' | 'season' | 'combat';

export interface CardLayers {
  /** Boss et plus : la rareté passe devant. */
  rarityLeads: boolean;
  frame: CardFrame;
  ring: EditionRing | null;
  overlays: EditionOverlay[];
  badges: EditionBadge[];
  /** Dos (quand le dos spécial peut s'afficher). */
  back: CardBackKind;
  /** Autour du dos (Boss+ : même 2ᵉ cadre qu'au recto). */
  backRing: EditionRing | null;
  /** Petit emblème de l'édition dans un coin du dos de rareté (Boss+). */
  backEmblem: EditionBadge | null;
  /** Reflet holo sur le dos (Boss+ Holo). */
  backReflection: boolean;
}

const BOSS_PLUS: readonly Rarity[] = ['boss', 'final', 'hof'];
export const rarityLeads = (rarity: Rarity) => BOSS_PLUS.includes(rarity);

const RING: Partial<Record<CardProvenance, EditionRing>> = {
  arena: 'neon',
  vip: 'gold',
  combat: 'steel',
};

/** Badge principal de l'édition (emblème du dos) : la provenance, sinon la finition. */
function mainBadge(finish: CardFinish, provenance: CardProvenance): EditionBadge | null {
  if (provenance === 'arena' || provenance === 'vip' || provenance === 'season') return provenance;
  if (provenance === 'combat') return 'combat';
  if (finish === 'holo' || finish === 'fullart') return finish;
  return null;
}

/**
 * Dos d'une carte Starter à Combo : Arène > Full art > Holo > Saison > Combat > VIP / Événement
 * > rareté > standard (Starter à Combo n'ont pas de dos de rareté).
 */
function lowBack(finish: CardFinish, provenance: CardProvenance): CardBackKind {
  if (provenance === 'arena') return 'arena';
  if (finish === 'fullart') return 'fullart';
  if (finish === 'holo') return 'holo';
  if (provenance === 'season') return 'season';
  if (provenance === 'combat') return 'combat';
  if (provenance === 'vip' || provenance === 'event') return provenance;
  return 'standard';
}

export function resolveCardLayers(
  rarity: Rarity,
  finish: CardFinish,
  provenance: CardProvenance = 'classic',
): CardLayers {
  const badges: EditionBadge[] = [];
  if (finish === 'holo') badges.push('holo');
  if (finish === 'fullart') badges.push('fullart');
  if (provenance !== 'classic' && provenance !== 'event') badges.push(provenance);

  if (rarityLeads(rarity)) {
    const overlays: EditionOverlay[] = [];
    if (finish === 'holo') overlays.push('holo');
    if (finish === 'fullart') overlays.push('fullart');
    if (provenance === 'arena' || provenance === 'vip' || provenance === 'combat') {
      overlays.push(provenance);
    }
    const ring = RING[provenance] ?? null;
    return {
      rarityLeads: true,
      frame: 'rarity',
      ring,
      overlays,
      badges,
      back: rarity as CardBackKind,
      backRing: ring,
      backEmblem: mainBadge(finish, provenance),
      backReflection: finish === 'holo',
    };
  }

  // Starter, Bonus, Combo : l'édition remplace le design (rectos d'édition existants).
  const frame: CardFrame =
    provenance === 'arena'
      ? 'arena'
      : finish === 'fullart'
        ? 'fullart'
        : provenance === 'vip' || provenance === 'event'
          ? provenance
          : 'rarity';
  const overlays: EditionOverlay[] = [];
  if (finish === 'holo' && frame !== 'arena') overlays.push('holo');
  if (provenance === 'combat') overlays.push('combat');
  const ring: EditionRing | null =
    provenance === 'season' ? 'season' : provenance === 'combat' ? 'steel' : null;
  return {
    rarityLeads: false,
    frame,
    ring,
    overlays,
    badges,
    back: lowBack(finish, provenance),
    backRing: null,
    backEmblem: null,
    backReflection: false,
  };
}

/** Finition et provenance d'un exemplaire, depuis ses champs (finish, variante, saison, duel). */
export function cardLayersOf(card: {
  rarity: Rarity;
  finish?: Finish;
  variant?: 'normal' | 'vip' | 'event';
  season?: unknown;
  combat?: boolean;
}): CardLayers {
  const finish: CardFinish =
    card.finish === 'holo' || card.finish === 'fullart' ? card.finish : 'normal';
  const provenance: CardProvenance =
    card.finish === 'arena'
      ? 'arena'
      : card.variant === 'event'
        ? 'event'
        : card.season
          ? 'season'
          : card.combat
            ? 'combat'
            : card.variant === 'vip'
              ? 'vip'
              : 'classic';
  return resolveCardLayers(card.rarity, finish, provenance);
}

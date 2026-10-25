import type { PixGrid } from '../palette';

export const PIX_SLOTS = ['head', 'face', 'body', 'hand', 'aura'] as const;
export type PixSlot = (typeof PIX_SLOTS)[number];
export const PIX_SLOT_LABELS: Record<PixSlot, string> = {
  head: 'Tête',
  face: 'Visage',
  body: 'Corps',
  hand: 'Main',
  aura: 'Aura',
};

/** Effet animé d'une aura (CSS du composant, en plus de ses pixels). */
export type PixAuraEffect = 'holo' | 'flame' | 'cartridge';

/**
 * Tenue de Pix : un calque 12×16 posé sur le corps, sous les yeux et la bouche. Ne change
 * jamais la forme de Pix ni ne touche au visage (test). Grille provisoire, remplaçable.
 */
export interface PixOutfit {
  code: string;
  slot: PixSlot;
  name: string;
  grid: PixGrid;
  effect?: PixAuraEffect;
}

export const layer = (rows: Record<number, string>): PixGrid =>
  Array.from({ length: 16 }, (_, y) => rows[y] ?? '............');

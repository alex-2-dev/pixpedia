import { ACHIEVEMENT_OUTFITS } from './achievements';
import { PRESS_START_OUTFITS } from './press-start';
import { SHOP_OUTFITS } from './shop';
import { SPECIAL_OUTFITS } from './special';
import type { PixOutfit } from './types';

export * from './types';
export { ACHIEVEMENT_OUTFITS, PRESS_START_OUTFITS, SHOP_OUTFITS, SPECIAL_OUTFITS };

/** Toutes les tenues livrées avec le jeu (le dashboard peut en ajouter, en base). */
export const PIX_OUTFITS: PixOutfit[] = [
  ...PRESS_START_OUTFITS,
  ...ACHIEVEMENT_OUTFITS,
  ...SPECIAL_OUTFITS,
  ...SHOP_OUTFITS,
];
export const PIX_OUTFITS_BY_CODE = new Map(PIX_OUTFITS.map((o) => [o.code, o]));

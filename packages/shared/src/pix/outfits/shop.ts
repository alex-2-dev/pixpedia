import { layer, type PixOutfit } from './types';

/**
 * Tenues hors saison de la boutique d'Octets (chantier B) : objets fixes, achetés en Octets,
 * jamais tirés d'un pack. Celles du passe et des succès restent gratuites. Grilles provisoires.
 */
export const SHOP_OUTFITS: PixOutfit[] = [
  {
    code: 'shop_crown',
    slot: 'head',
    name: 'Couronne d’octets',
    grid: layer({
      0: '..y.yy.yy.y.',
      1: '..yyyyyyyy..',
    }),
  },
  {
    code: 'shop_red_scarf',
    slot: 'body',
    name: 'Écharpe rouge',
    grid: layer({
      11: '.rrrrrrrrrr.',
      12: '...rr.......',
    }),
  },
  {
    code: 'shop_blue_band',
    slot: 'head',
    name: 'Bandeau bleu',
    grid: layer({
      1: '.bbbbbbbbbb.',
    }),
  },
];

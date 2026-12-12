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
  // Tenues du 12/12 (lot « objets en Octets ») : jamais sur les yeux ni la bouche (test).
  {
    code: 'shop_wizard_hat',
    slot: 'head',
    name: 'Chapeau de mage',
    grid: layer({
      0: '....ppyp....',
      1: '.pppppppppp.',
    }),
  },
  {
    code: 'shop_headphones',
    slot: 'head',
    name: 'Casque audio',
    grid: layer({
      0: '..kkkkkkkk..',
      1: '.k........k.',
      4: 'b..........b',
      5: 'bb........bb',
      6: 'b..........b',
    }),
  },
  {
    code: 'shop_bow_tie',
    slot: 'body',
    name: 'Nœud papillon',
    grid: layer({
      11: '....h..h....',
      12: '....hhhh....',
      13: '....h..h....',
    }),
  },
  {
    code: 'shop_sword',
    slot: 'hand',
    name: 'Épée pixel',
    grid: layer({
      5: '..........w.',
      6: '..........w.',
      7: '..........w.',
      8: '..........w.',
      9: '..........w.',
      10: '.........yyy',
      11: '..........y.',
    }),
  },
  {
    code: 'shop_flame_aura',
    slot: 'aura',
    name: 'Aura de flammes',
    effect: 'flame',
    grid: layer({
      3: 'f..........f',
      8: 'r..........r',
      13: 'f..........f',
    }),
  },
  {
    code: 'shop_neon_aura',
    slot: 'aura',
    name: 'Aura néon',
    effect: 'holo',
    grid: layer({
      0: 'h..........b',
      7: 'b..........h',
      15: 'h..........b',
    }),
  },
];

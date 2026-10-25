import { layer, type PixOutfit } from './types';

/** Tenues PRESS START (passe S0 et S1, paliers 10, 25 et 40). */
export const PRESS_START_OUTFITS: PixOutfit[] = [
  {
    code: 'ps_cap',
    slot: 'head',
    name: 'Casquette rétro',
    grid: layer({
      0: '..rrrrrrrr..',
      1: '.rrrrrrrrrrr',
    }),
  },
  {
    code: 'ps_pad',
    slot: 'hand',
    name: 'Manette',
    grid: layer({
      11: '.........kkk',
      12: '........kk*k',
      13: '........kkkk',
    }),
  },
  {
    code: 'ps_cartridge',
    slot: 'aura',
    name: 'Aura cartouche',
    effect: 'cartridge',
    grid: layer({
      0: 'y..........y',
      7: 'y..........y',
      15: 'y..........y',
    }),
  },
];

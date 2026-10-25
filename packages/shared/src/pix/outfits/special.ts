import { layer, type PixOutfit } from './types';

/** Tenues exclusives et de communauté (bêta, clan). */
export const SPECIAL_OUTFITS: PixOutfit[] = [
  {
    code: 'tester_s0',
    slot: 'head',
    name: 'Testeur S0',
    grid: layer({
      0: '..gggggggg..',
      1: '.ggggggggggg',
    }),
  },
  {
    // Couleur du clan du joueur (`c`, variable CSS --pix-clan).
    code: 'clan_scarf',
    slot: 'body',
    name: 'Écharpe de clan',
    grid: layer({
      11: '.cccccccccc.',
      12: '........cc..',
    }),
  },
  {
    code: 'holo_shine',
    slot: 'aura',
    name: 'Scintillement holo',
    effect: 'holo',
    grid: layer({
      1: 'h..........h',
      9: '*..........*',
    }),
  },
];

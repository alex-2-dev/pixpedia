import { layer, type PixOutfit } from './types';

/** Tenues des succès (« 10 HoF », tutoriel du duel fini). */
export const ACHIEVEMENT_OUTFITS: PixOutfit[] = [
  {
    code: 'hof_laurels',
    slot: 'head',
    name: 'Couronne de lauriers',
    grid: layer({
      0: '.GG.y..y.GG.',
      1: 'G..........G',
    }),
  },
  {
    code: 'ninja_band',
    slot: 'head',
    name: 'Bandeau ninja',
    grid: layer({
      1: '.rrrrrrrrrrr',
      2: '...........r',
    }),
  },
];

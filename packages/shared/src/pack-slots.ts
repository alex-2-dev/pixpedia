import type { SeasonSeal } from './schemas';

/** Un type de pack du joueur sur l'accueil (carousel et menu « Packs »), même à 0. */
export interface PackSlot {
  /** Unique dans la liste (`season`, `event:S1-LANCEMENT`…). */
  key: string;
  /** Code du type de pack (`pack_types.code`). */
  code: string;
  packTypeId: number | null;
  name: string;
  /** Packs ouvrables maintenant. */
  count: number;
  /** Prochain pack (ISO), `null` si ce pack se gagne ou s'il n'y en aura plus. */
  nextAt: string | null;
  /** Pack de saison : sceau, et part de packs bonus. */
  season?: SeasonSeal;
  bonus?: number;
  /** Pack d'événement : code de l'événement. */
  event?: string;
}

/** Packs ouvrables d'abord, puis les autres ; l'ordre reçu est gardé dans chaque groupe. */
export const sortPackSlots = <T extends { count: number }>(slots: readonly T[]): T[] => [
  ...slots.filter((s) => s.count > 0),
  ...slots.filter((s) => s.count <= 0),
];

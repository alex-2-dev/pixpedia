import { normalizeFinish, type CardView, type Finish } from '@pixpedia/shared';
import type { CardData } from './types';

/** Champs propres à un exemplaire possédé ou tiré. */
export interface CopyInfo {
  finish?: Finish | string;
  isNew?: boolean;
  isBound?: boolean;
  eventName?: string | null;
  obtainedAt?: string | null;
  /** Calculé par le serveur : possédée ou déjà possédée (sinon, dos standard). */
  discovered?: boolean;
  /** Édition Combat (pack de combat). */
  combat?: boolean;
  /** Variante VIP (pack abonné Pixpedia+) : cadre or. */
  vip?: boolean;
}

/** Convertit la vue carte de l'API vers les données du composant (PV = hp, VIT = spd). */
export function toCardData(v: CardView & CopyInfo): CardData {
  return {
    id: v.cardId,
    number: v.number,
    series: v.seriesCode,
    name: v.name,
    year: v.year,
    platform: v.platform,
    family: v.family,
    rarity: v.rarity,
    cost: v.cost,
    stats: { atk: v.atk, def: v.def, pv: v.hp, vit: v.spd },
    cover: v.coverUrl,
    isNew: v.isNew ?? false,
    isBound: v.isBound ?? false,
    // Ancien nom « full_art » lu comme « fullart » ; une finition inconnue s'affiche normale.
    finish: normalizeFinish(v.finish),
    eventName: v.eventName,
    obtainedAt: v.obtainedAt,
    variant: v.vip ? 'vip' : 'normal',
    discovered: v.discovered ?? false,
    addon: v.addon ?? null,
    edition: v.edition
      ? {
          kind: v.edition.kind,
          year: v.edition.year,
          platforms: v.edition.platforms,
          originalYear: v.edition.originalYear,
        }
      : null,
    season: v.season ?? null,
    combat: v.combat ?? false,
  };
}

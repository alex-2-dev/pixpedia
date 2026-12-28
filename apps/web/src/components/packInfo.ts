import type { PackSlot } from '@pixpedia/shared';

/** Textes d'un type de pack : précision sous le nom, et comment l'obtenir quand il est à 0. */
interface PackInfo {
  name?: string;
  detail?: string;
  how?: string;
  /** Page où l'obtenir. */
  to?: string;
}

const INFO: Record<string, PackInfo> = {
  season: { detail: 'Cartes liées de la saison', to: '/saison' },
  event: { detail: 'Pack gratuit de l’événement' },
  combat: {
    detail: 'Édition Combat, une Combo ou mieux',
    how: 'Se gagne en duel classé',
    to: '/combat',
  },
  collection: {
    detail: 'Une Combo ou mieux garantie',
    how: 'Se gagne avec les paliers et le classement de la saison',
    to: '/saison',
  },
  subscriber: {
    name: 'Pack VIP Pixpedia+',
    detail: '8 cartes Variante VIP (liées)',
    how: 'Inclus dans Pixpedia+',
    to: '/abonnement',
  },
  welcome: { detail: 'Offert par ton parrain, cartes liées 30 jours' },
  referral: {
    detail: 'Gagné grâce à tes filleuls',
    how: 'Se gagne en parrainant un ami',
    to: '/parrainage',
  },
  clan: {
    detail: 'Gagné au coffre, cartes liées',
    how: 'Se gagne au coffre de ton clan',
    to: '/clan',
  },
};

/** Un type de pack inconnu ici s'affiche quand même, avec le nom donné par le serveur. */
export function packInfo(slot: PackSlot): PackInfo & { name: string } {
  const info = INFO[slot.code] ?? {};
  return {
    ...info,
    name: info.name ?? slot.name,
    ...(slot.event ? { to: `/evenements/${slot.event}` } : {}),
  };
}

/** Au plus 10 packs par ouverture groupée, sauf le pack standard (stock déjà plafonné). */
export const MAX_BATCH = 10;

/** Packs ouverts par « Tout ouvrir » : un pack d'événement s'ouvre un par un. */
export const batchOf = (slot: PackSlot) =>
  slot.code === 'standard' ? slot.count : Math.min(slot.event ? 1 : MAX_BATCH, slot.count);

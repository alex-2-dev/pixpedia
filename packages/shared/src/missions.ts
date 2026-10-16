import { rarityRank, type Rarity } from './constants';
import type { FeatureFlag } from './flags';

/**
 * Missions (spec §26.9, §26.10) : 3 du jour (une remplaçable), 3 de la semaine, et une mission
 * « découverte » par jour pendant les 7 premiers jours. Jamais de paiement ni d'achat en
 * boutique. Le serveur compte les événements du jeu ; les missions d'un lot pas encore codé
 * (saisons, communauté, pronostics) déclarent le drapeau dont elles dépendent.
 */

export type MissionEvent =
  | { type: 'pack_opened'; count: number }
  | { type: 'card_revealed'; rarity: Rarity; isNew: boolean }
  | { type: 'recycled'; copies: number }
  | { type: 'forged'; rarity: Rarity }
  | { type: 'set_viewed' }
  | { type: 'shop_viewed' }
  | { type: 'wishlist_added' }
  | { type: 'season_pack_opened' };

export type MissionPeriod = 'day' | 'week' | 'discovery';

export interface MissionDef {
  code: string;
  period: MissionPeriod;
  label: string;
  target: number;
  /** Progression apportée par un événement (0 s'il ne compte pas). */
  progress: (e: MissionEvent) => number;
  /** Mission d'un lot à venir : proposée seulement quand son drapeau est ouvert. */
  requires?: FeatureFlag;
}

const atLeast = (r: Rarity, min: Rarity) => rarityRank(r) >= rarityRank(min);

export const MISSIONS: MissionDef[] = [
  // --- Du jour ---
  {
    code: 'day_open_10',
    period: 'day',
    label: 'Ouvrir 10 packs',
    target: 10,
    progress: (e) => (e.type === 'pack_opened' ? e.count : 0),
  },
  {
    code: 'day_combo',
    period: 'day',
    label: 'Tirer une carte Combo ou mieux',
    target: 1,
    progress: (e) => (e.type === 'card_revealed' && atLeast(e.rarity, 'combo') ? 1 : 0),
  },
  {
    code: 'day_new_3',
    period: 'day',
    label: 'Ajouter 3 nouvelles cartes à ta collection',
    target: 3,
    progress: (e) => (e.type === 'card_revealed' && e.isNew ? 1 : 0),
  },
  {
    code: 'day_recycle_10',
    period: 'day',
    label: 'Transformer 10 doublons en éclats',
    target: 10,
    progress: (e) => (e.type === 'recycled' ? e.copies : 0),
  },
  {
    code: 'day_season_all',
    period: 'day',
    label: 'Ouvrir tes 4 packs de saison du jour',
    target: 4,
    progress: (e) => (e.type === 'season_pack_opened' ? 1 : 0),
    requires: 'FEATURE_SEASONS',
  },
  {
    code: 'day_open_20',
    period: 'day',
    label: 'Ouvrir 20 packs',
    target: 20,
    progress: (e) => (e.type === 'pack_opened' ? e.count : 0),
  },
  // --- De la semaine ---
  {
    code: 'week_open_100',
    period: 'week',
    label: 'Ouvrir 100 packs',
    target: 100,
    progress: (e) => (e.type === 'pack_opened' ? e.count : 0),
  },
  {
    code: 'week_recycle_50',
    period: 'week',
    label: 'Transformer 50 doublons en éclats',
    target: 50,
    progress: (e) => (e.type === 'recycled' ? e.copies : 0),
  },
  {
    code: 'week_boss_3',
    period: 'week',
    label: 'Tirer 3 cartes Boss ou mieux',
    target: 3,
    progress: (e) => (e.type === 'card_revealed' && atLeast(e.rarity, 'boss') ? 1 : 0),
  },
  {
    code: 'week_season_20',
    period: 'week',
    label: 'Ouvrir 20 packs de saison',
    target: 20,
    progress: (e) => (e.type === 'season_pack_opened' ? 1 : 0),
    requires: 'FEATURE_SEASONS',
  },
  {
    code: 'week_new_30',
    period: 'week',
    label: 'Ajouter 30 nouvelles cartes à ta collection',
    target: 30,
    progress: (e) => (e.type === 'card_revealed' && e.isNew ? 1 : 0),
  },
  // --- Découverte (7 premiers jours, une par jour, dans l'ordre) ---
  {
    code: 'disc_set',
    period: 'discovery',
    label: 'Regarder un set',
    target: 1,
    progress: (e) => (e.type === 'set_viewed' ? 1 : 0),
  },
  {
    code: 'disc_shop',
    period: 'discovery',
    label: 'Faire un tour dans la boutique',
    target: 1,
    progress: (e) => (e.type === 'shop_viewed' ? 1 : 0),
  },
  {
    code: 'disc_recycle',
    period: 'discovery',
    label: 'Transformer un doublon en éclats',
    target: 1,
    progress: (e) => (e.type === 'recycled' ? e.copies : 0),
  },
  {
    code: 'disc_wish',
    period: 'discovery',
    label: 'Ajouter une carte à ta liste de souhaits',
    target: 1,
    progress: (e) => (e.type === 'wishlist_added' ? 1 : 0),
  },
  {
    code: 'disc_forge',
    period: 'discovery',
    label: 'Fabriquer une carte à la forge',
    target: 1,
    progress: (e) => (e.type === 'forged' ? 1 : 0),
  },
  {
    code: 'disc_boss',
    period: 'discovery',
    label: 'Tirer une carte Boss ou mieux',
    target: 1,
    progress: (e) => (e.type === 'card_revealed' && atLeast(e.rarity, 'boss') ? 1 : 0),
  },
  {
    code: 'disc_open_20',
    period: 'discovery',
    label: 'Ouvrir 20 packs',
    target: 20,
    progress: (e) => (e.type === 'pack_opened' ? e.count : 0),
  },
];

export const MISSIONS_BY_CODE = new Map(MISSIONS.map((m) => [m.code, m]));

/** Hachage simple et stable (FNV-1a) : mêmes missions pour un joueur et un jour donnés. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Mission proposée et son poids (réglage `missions.pool`, par saison) ; poids 0 = retirée. */
export interface MissionWeight {
  code: string;
  weight: number;
}

/** Liste de départ : toutes les missions du jour et de la semaine, même poids. */
export const DEFAULT_MISSION_POOL: MissionWeight[] = MISSIONS.filter(
  (m) => m.period !== 'discovery',
).map((m) => ({ code: m.code, weight: 1 }));

/**
 * Missions tirées pour un joueur et une période : `count` codes différents, stables (même
 * joueur, même jour, même résultat), parmi celles dont le lot est ouvert, sauf `exclude`.
 * Tirage pondéré sans remise (clé `u^(1/poids)`, u tiré du hachage) : une mission de poids 3
 * sort environ trois fois plus souvent qu'une mission de poids 1 ; poids 0 ou absente = jamais.
 */
export function pickMissions(
  period: Exclude<MissionPeriod, 'discovery'>,
  count: number,
  seed: string,
  flags: Partial<Record<FeatureFlag, boolean>>,
  exclude: readonly string[] = [],
  pool: readonly MissionWeight[] = DEFAULT_MISSION_POOL,
): MissionDef[] {
  const weight = new Map(pool.map((p) => [p.code, p.weight]));
  const key = (m: MissionDef) => {
    const u = (hash(`${seed}:${m.code}`) + 1) / 4_294_967_297;
    return Math.pow(u, 1 / weight.get(m.code)!);
  };
  return MISSIONS.filter(
    (m) =>
      m.period === period &&
      (weight.get(m.code) ?? 0) > 0 &&
      !exclude.includes(m.code) &&
      (!m.requires || flags[m.requires] === true),
  )
    .map((m) => ({ m, k: key(m) }))
    .sort((a, b) => b.k - a.k || a.m.code.localeCompare(b.m.code))
    .slice(0, count)
    .map((x) => x.m);
}

/** Mission découverte du jour `accountDay` (0 = jour de l'inscription), `null` après 7 jours. */
export function discoveryMission(accountDay: number): MissionDef | null {
  const list = MISSIONS.filter((m) => m.period === 'discovery');
  return accountDay >= 0 && accountDay < list.length ? list[accountDay]! : null;
}

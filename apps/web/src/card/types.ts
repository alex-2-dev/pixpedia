import type { Family, Finish, Rarity, SeasonSeal } from '@pixpedia/shared';

export type { SeasonSeal };

export interface CardEvent {
  name: string;
  region: string;
  seed: number;
  index: number;
  total: number;
  steps: { label: string; done: boolean }[];
}

/** Données affichées par le composant carte (voir le tableau « variables » du design). */
export interface CardData {
  id: number;
  number: string;
  series: string;
  name: string;
  year: number | null;
  platform: string | null;
  family: Family | null;
  rarity: Rarity;
  cost: number;
  stats: { atk: number; def: number; pv: number; vit: number };
  cover: string | null;
  isNew?: boolean;
  isBound?: boolean;
  /** Finition de l'exemplaire (apparence seulement) : normale, holo, full art ou Édition Arène. */
  finish?: Finish;
  /** Édition Arène : nom de l'événement et date d'obtention (ISO). */
  eventName?: string | null;
  obtainedAt?: string | null;
  /** Cadre doré VIP (prévu, pas encore attribué). */
  variant?: 'normal' | 'vip';
  /** Carte d'événement (prévue, pas encore attribuée). */
  event?: CardEvent;
  /** Le joueur possède ou a possédé la carte : condition pour afficher son dos spécial. */
  discovered?: boolean;
  /** DLC ou extension d'un jeu (badge sur la carte). */
  addon?: 'dlc' | 'expansion' | null;
  /**
   * Édition de l'exemplaire (remake, remaster, portage) : bandeau sur l'illustration
   * (maquette, section 3 bis). Jaquette, année et plateforme sont déjà celles de l'édition.
   */
  edition?: {
    kind: 'remake' | 'remaster' | 'port' | 'version';
    year: number | null;
    platforms: string | null;
    originalYear: number | null;
  } | null;
  /** Édition Combat (gagnée en duel, lot 4) : 2ᵉ cadre acier, rayures, bandeau. */
  combat?: boolean;
  /** Édition Saison (maquette, section 3) : cadre PRESS START, sceau, dos BIOS. */
  season?: SeasonSeal | null;
}

export const EDITION_TEXT: Record<'remake' | 'remaster' | 'port' | 'version', string> = {
  version: 'ÉDITION',
  remake: 'REMAKE',
  remaster: 'REMASTER',
  port: 'PORTAGE',
};

export interface RarityStyle {
  label: string;
  color: string;
  /** Ciel haut, ciel bas, collines, soleil du paysage de remplacement. */
  scene: readonly [string, string, string, string];
  meta: string;
  /** Reflet qui balaie la carte : couleur, durée. */
  sh?: readonly [string, string];
}

export const RARITY_STYLE: Record<Rarity, RarityStyle> = {
  starter: {
    label: 'Starter',
    color: '#8A93A6',
    scene: ['#5B6478', '#2E3444', '#232836', '#C9CDD6'],
    meta: '#A79DB3',
  },
  bonus: {
    label: 'Bonus',
    color: '#3FB27F',
    scene: ['#3E7A66', '#1E3A33', '#163028', '#E7F6C9'],
    meta: '#8FCFB2',
    sh: ['rgba(255,255,255,.14)', '6s'],
  },
  combo: {
    label: 'Combo',
    color: '#3D8BFF',
    scene: ['#2D5BB8', '#17284F', '#0F1D3B', '#BFD7FF'],
    meta: '#8FB6FF',
    sh: ['rgba(160,200,255,.22)', '5s'],
  },
  boss: {
    label: 'Boss',
    color: '#A05CFF',
    scene: ['#4A2A7A', '#1A1030', '#120A22', '#FF5C7A'],
    meta: '#C9A8FF',
    sh: ['rgba(220,190,255,.28)', '4.5s'],
  },
  final: {
    label: 'Boss final',
    color: '#FF8A3D',
    scene: ['#7A2E12', '#2A120A', '#1A0A05', '#FFE08A'],
    meta: '#FFC48F',
    sh: ['rgba(255,220,160,.32)', '4s'],
  },
  hof: {
    label: 'Hall of Fame',
    color: '#FFD23F',
    scene: ['#3B2F7A', '#120E2A', '#0B0818', '#FFD23F'],
    meta: '#FFE9A8',
    sh: ['rgba(255,255,255,.45)', '3s'],
  },
};

/** Texte court sur la carte (place limitée) ; libellés complets dans `FAMILY_LABELS`. */
export const FAMILY_TEXT: Record<Family, string> = {
  action: 'ACTION',
  strategie: 'STRATÉGIE',
  reflexion: 'RÉFLEXION',
  tir: 'TIR',
  course: 'COURSE',
  rpg: 'RPG',
};

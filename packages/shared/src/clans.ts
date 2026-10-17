import { z } from 'zod';
import { RARITY_KEYS, type Rarity } from './constants';
import type { EconomyConfig } from './economy';
import type { MissionEvent } from './missions';

/** Clans (lot 5, spec §25.6). Réglages : clé `clans` d'`economy_config`. */
export type ClansConfig = EconomyConfig['clans'];

export const CLAN_ROLES = ['leader', 'officer', 'member'] as const;
export type ClanRole = (typeof CLAN_ROLES)[number];
export const CLAN_RECRUIT = ['open', 'request', 'invite'] as const;
export type ClanRecruit = (typeof CLAN_RECRUIT)[number];

/** Bibliothèque d'emblèmes pixel (dessins dans le front). */
export const CLAN_EMBLEMS = [
  'sword',
  'shield',
  'crown',
  'skull',
  'star',
  'flame',
  'bolt',
  'moon',
  'eye',
  'tower',
  'dragon',
  'gem',
] as const;
export const CLAN_COLORS = [
  '#4FE3D1',
  '#3D8BFF',
  '#A05CFF',
  '#FF8A3D',
  '#3FB27F',
  '#FF5C7A',
  '#F2C94C',
  '#EADFC8',
] as const;

/** Devises prédéfinies (pas de description libre, §25.1). */
export const CLAN_MOTTOS = {
  collect: 'Toutes les cartes, une par une.',
  hof: 'À la chasse aux Hall of Fame.',
  retro: 'Le rétro avant tout.',
  duel: 'On se retrouve dans l’arène.',
  chill: 'Tranquilles, mais réguliers.',
  daily: 'Un pack par jour, minimum.',
  sets: 'Aucun set ne nous résiste.',
  newbies: 'Nouveaux joueurs bienvenus.',
  french: 'Clan francophone.',
  night: 'Joueurs de la nuit.',
} as const;
export type ClanMotto = keyof typeof CLAN_MOTTOS;
export const CLAN_MOTTO_KEYS = Object.keys(CLAN_MOTTOS) as [ClanMotto, ...ClanMotto[]];

export const clanNameSchema = z
  .string()
  .trim()
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{N} '’.-]{1,22}[\p{L}\p{N}.]$/u,
    '3 à 24 caractères : lettres, chiffres, espaces, apostrophes et tirets',
  );
export const clanTagSchema = z
  .string()
  .trim()
  .transform((t) => t.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{3,4}$/, '3 ou 4 lettres ou chiffres'));

export const clanIdentitySchema = z
  .object({
    emblem: z.enum(CLAN_EMBLEMS),
    emblemColor: z.enum(CLAN_COLORS),
    motto: z.enum(CLAN_MOTTO_KEYS),
    recruit: z.enum(CLAN_RECRUIT),
  })
  .strict();
export const clanCreateSchema = clanIdentitySchema
  .extend({ name: clanNameSchema, tag: clanTagSchema })
  .strict();

/* ---------- Objectifs de la semaine ---------- */

export type ClanObjectiveType = ClansConfig['objectives'][number]['type'];
export type ClanEvent = MissionEvent | { type: 'duel_won' };

const BOSS_PLUS: readonly Rarity[] = RARITY_KEYS.slice(RARITY_KEYS.indexOf('boss'));

export const CLAN_OBJECTIVES: Record<
  ClanObjectiveType,
  { label: (target: number) => string; progress: (e: ClanEvent) => number }
> = {
  packs_opened: {
    label: (n) => `Le clan ouvre ${n} packs`,
    progress: (e) => (e.type === 'pack_opened' ? e.count : 0),
  },
  new_cards: {
    label: (n) => `Le clan découvre ${n} nouvelles cartes`,
    progress: (e) => (e.type === 'card_revealed' && e.isNew ? 1 : 0),
  },
  boss_plus: {
    label: (n) => `Le clan tire ${n} cartes Boss ou mieux`,
    progress: (e) => (e.type === 'card_revealed' && BOSS_PLUS.includes(e.rarity) ? 1 : 0),
  },
  recycled: {
    label: (n) => `Le clan recycle ${n} doublons`,
    progress: (e) => (e.type === 'recycled' ? e.copies : 0),
  },
  duel_wins: {
    label: (n) => `Le clan gagne ${n} duels classés`,
    progress: (e) => (e.type === 'duel_won' ? 1 : 0),
  },
};

/** Points d'une liste d'événements pour un objectif (et pour la participation : toute action). */
export function clanProgress(type: ClanObjectiveType, events: readonly ClanEvent[]): number {
  return events.reduce((a, e) => a + CLAN_OBJECTIVES[type].progress(e), 0);
}

/** Hachage déterministe (FNV-1a) : mêmes objectifs pour un clan et une semaine donnés. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Objectifs de la semaine : `objectivesPerWeek` types différents tirés selon leur poids
 * (déterministe par clan et semaine), cible = `perMember` × max(membres, `objectiveMinMembers`).
 */
export function pickClanObjectives(
  cfg: ClansConfig,
  clanId: number,
  week: string,
  members: number,
): { type: ClanObjectiveType; target: number }[] {
  const pool = cfg.objectives.filter((o) => o.weight > 0);
  const out: { type: ClanObjectiveType; target: number }[] = [];
  let seed = hash(`${clanId}:${week}`);
  while (out.length < cfg.objectivesPerWeek && pool.length) {
    const total = pool.reduce((a, o) => a + o.weight, 0);
    let roll = seed % total;
    seed = hash(String(seed));
    const i = pool.findIndex((o) => (roll -= o.weight) < 0);
    const o = pool.splice(i, 1)[0]!;
    out.push({
      type: o.type,
      target: Math.max(1, Math.round(o.perMember * Math.max(members, cfg.objectiveMinMembers))),
    });
  }
  return out;
}

/** Contenu du coffre pour `done` objectifs remplis (le palier le plus haut atteint), ou `null`. */
export function clanChestTier(cfg: ClansConfig, done: number) {
  return (
    [...cfg.chest].sort((a, b) => b.objectives - a.objectives).find((t) => done >= t.objectives) ??
    null
  );
}

/** Points du classement mensuel. */
export function clanScore(cfg: ClansConfig, objectivesDone: number, codexCards: number): number {
  return Math.round(objectivesDone * cfg.ranking.objective + codexCards * cfg.ranking.codexCard);
}

/**
 * Successeur d'un chef parti ou inactif : l'officier le plus actif, sinon le membre le plus
 * actif ; à égalité, le plus ancien. `null` si personne.
 */
export function nextLeader<T extends { role: ClanRole; points: number; joinedAt: Date }>(
  members: readonly T[],
): T | null {
  const rank = (m: T) => (m.role === 'officer' ? 0 : m.role === 'member' ? 1 : 2);
  return (
    [...members]
      .filter((m) => m.role !== 'leader')
      .sort(
        (a, b) =>
          rank(a) - rank(b) || b.points - a.points || a.joinedAt.getTime() - b.joinedAt.getTime(),
      )[0] ?? null
  );
}

/** Mois (heure de Paris) d'une clé de semaine ou de jour `YYYY-MM-DD` → `YYYY-MM`. */
export const monthOf = (dayKey: string) => dayKey.slice(0, 7);

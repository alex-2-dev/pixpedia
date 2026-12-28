import { z } from 'zod';
import { nextParisMidnight } from './gameclock';

/**
 * Événements (lot 7, spec §18 et §18.10) : règles pures du planificateur (types, statuts,
 * configuration, alertes de la frise, liste de contrôle, passage automatique des statuts,
 * export). Partagées par le back-office, l'API et le job `event-lifecycle`.
 */

export const EVENT_TYPES = ['esport', 'thematic', 'community'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  esport: 'Esport',
  thematic: 'Thématique',
  community: 'Communautaire',
};

export const EVENT_STATUSES = [
  'draft',
  'ready',
  'scheduled',
  'active',
  'results',
  'ended',
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'Brouillon',
  ready: 'Prêt',
  scheduled: 'Programmé',
  active: 'En cours',
  results: 'Résultats',
  ended: 'Terminé',
};

/** Un événement lancé garde ses dates et son contenu ; seuls textes et visuels changent. */
export const isEventLocked = (s: EventStatus) => s === 'active' || s === 'results' || s === 'ended';

const DAY = 86_400_000;
const cosmetic = z.enum(['badge', 'frame', 'background', 'title', 'avatar', 'cardBack']);

/** Réglages communs : récompenses et économie (§18.4, §18.5, §18.7). Tout est gratuit. */
const commonConfig = {
  rewards: z
    .object({
      /** Cosmétique de participation (tout joueur qui a participé), ou aucun. */
      participation: cosmetic.nullable(),
      /** Cosmétiques par nombre de collections complétées (esport) ou de paliers (autres). */
      tiers: z
        .array(
          z
            .object({
              count: z.number().int().min(1),
              cosmetic,
              title: z.string().max(60).nullable(),
            })
            .strict(),
        )
        .max(6),
    })
    .strict(),
  economy: z
    .object({
      /** XP de passe par pronostic juste. */
      xpPerCorrect: z.number().int().min(0),
      /** Bonus outsider (§18.4) : coins par pronostic juste sur l'outsider, plafond par événement. */
      outsiderCoins: z.number().int().min(0),
      outsiderCap: z.number().int().min(0),
      /** Ancienneté minimale du compte pour participer (anti multi-comptes). */
      accountAgeDays: z.number().int().min(0),
      /** Cartes par pack d'événement. */
      packSize: z.number().int().min(1).max(10),
    })
    .strict(),
};

export const eventConfigSchema = z
  .object({
    ...commonConfig,
    /** Thématique : critères du pack temporaire (filtre sur le catalogue). */
    pool: z
      .object({
        genres: z.array(z.string().max(60)).max(20),
        themes: z.array(z.string().max(60)).max(20),
        franchises: z.array(z.string().max(80)).max(20),
        platforms: z.array(z.string().max(40)).max(20),
        /** Packs thématiques gratuits par jour et par joueur. */
        dailyPacks: z.number().int().min(0).max(10),
      })
      .strict()
      .nullable(),
    /** Communautaire : objectif collectif (jauge globale) et ses paliers. */
    goal: z
      .object({
        metric: z.enum(['packs_opened', 'cards_revealed', 'duel_wins']),
        target: z.number().int().min(1),
        label: z.string().min(1).max(80),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type EventConfig = z.infer<typeof eventConfigSchema>;

/** Configuration de départ d'un type (copiée ensuite de l'événement précédent du même type). */
export function defaultEventConfig(type: EventType): EventConfig {
  return {
    rewards: {
      participation: 'badge',
      tiers:
        type === 'esport'
          ? [
              { count: 1, cosmetic: 'badge', title: null },
              { count: 2, cosmetic: 'frame', title: null },
              { count: 3, cosmetic: 'background', title: 'Pronostiqueur {name}' },
            ]
          : [],
    },
    economy: {
      xpPerCorrect: 40,
      outsiderCoins: 20,
      outsiderCap: 100,
      accountAgeDays: 30,
      packSize: 3,
    },
    pool:
      type === 'thematic'
        ? { genres: [], themes: [], franchises: [], platforms: [], dailyPacks: 1 }
        : null,
    goal:
      type === 'community'
        ? { metric: 'packs_opened', target: 100_000, label: '100 000 packs ouverts' }
        : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Frise commune saisons + événements (§18.10).

export interface TimelineEvent {
  code: string;
  status: EventStatus;
  startsAt: Date;
  endsAt: Date;
}
export interface TimelineSeasonSpan {
  code: string;
  startsAt: Date;
  /** Fin des packs de saison : début de la semaine de transition. */
  playEndsAt: Date | null;
  endsAt: Date | null;
}

export type EventAlert =
  | { kind: 'overlap'; a: string; b: string }
  | { kind: 'two_seasons'; code: string }
  | { kind: 'transition'; code: string; season: string }
  | { kind: 'not_ready'; code: string; days: number };

/** Alerte « pas prêt » à J−7 (§18.10). */
export const EVENT_NOT_READY_DAYS = 7;

const within = (t: number, s: TimelineSeasonSpan) =>
  t >= s.startsAt.getTime() && (s.endsAt === null || t < s.endsAt.getTime());

export function eventAlerts(
  events: readonly TimelineEvent[],
  seasons: readonly TimelineSeasonSpan[],
  now: Date,
): EventAlert[] {
  const out: EventAlert[] = [];
  const live = events.filter((e) => e.status !== 'ended');
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!;
      const b = live[j]!;
      if (a.startsAt < b.endsAt && b.startsAt < a.endsAt)
        out.push({ kind: 'overlap', a: a.code, b: b.code });
    }
  }
  for (const e of live) {
    const start = seasons.find((s) => within(e.startsAt.getTime(), s));
    const end = seasons.find((s) => within(e.endsAt.getTime() - 1, s));
    if (start && end && start.code !== end.code) out.push({ kind: 'two_seasons', code: e.code });
    for (const s of seasons) {
      if (!s.playEndsAt || !s.endsAt) continue;
      if (e.startsAt < s.endsAt && s.playEndsAt < e.endsAt) {
        out.push({ kind: 'transition', code: e.code, season: s.code });
      }
    }
    const days = Math.ceil((e.startsAt.getTime() - now.getTime()) / DAY);
    if (e.status === 'draft' && days >= 0 && days <= EVENT_NOT_READY_DAYS) {
      out.push({ kind: 'not_ready', code: e.code, days });
    }
  }
  return out;
}

export function eventAlertText(a: EventAlert): string {
  switch (a.kind) {
    case 'overlap':
      return `${a.a} et ${a.b} ont lieu en même temps.`;
    case 'two_seasons':
      return `${a.code} est à cheval sur deux saisons.`;
    case 'transition':
      return `${a.code} tombe pendant la semaine de transition de ${a.season}.`;
    case 'not_ready':
      return `${a.code} commence dans ${a.days} j et n’est pas prêt.`;
  }
}

// ---------------------------------------------------------------------------------------------
// Liste de contrôle « prêt » (§18.10).

/** Validations d'admin nécessaires pour passer un événement en « prêt » (les saisons en gardent 2). */
export const EVENT_APPROVALS_REQUIRED = 1;

export const EVENT_CHECK_KEYS = [
  'dates',
  'content',
  'visuals',
  'rewards',
  'announcements',
  'approvals',
] as const;
export type EventCheckKey = (typeof EVENT_CHECK_KEYS)[number];
export const EVENT_CHECK_LABELS: Record<EventCheckKey, string> = {
  dates: 'Dates dans une seule saison, sans chevauchement',
  content: 'Matchs, pool ou objectif complets',
  visuals: 'Visuels de toutes les cartes d’équipe',
  rewards: 'Récompenses définies',
  announcements: 'Annonces rédigées (teaser, ouverture, fin)',
  approvals: 'Validé par un admin',
};

export interface EventCheckInput {
  type: EventType;
  config: EventConfig;
  alerts: readonly EventAlert[];
  code: string;
  startsAt: Date;
  endsAt: Date;
  /** Esport : matchs, collections et cartes d'équipe (avec ou sans visuel). */
  matches: number;
  teamCards: number;
  teamCardsWithArt: number;
  announcements: readonly string[];
  approvals: number;
}

export const EVENT_ANNOUNCEMENT_KINDS = ['teaser', 'launch', 'reminder', 'results', 'end'] as const;
export type EventAnnouncementKind = (typeof EVENT_ANNOUNCEMENT_KINDS)[number];
export const EVENT_ANNOUNCEMENT_LABELS: Record<EventAnnouncementKind, string> = {
  teaser: 'Teaser (J−7)',
  launch: 'Ouverture',
  reminder: 'Rappel',
  results: 'Résultats',
  end: 'Fin',
};
/** Annonces obligatoires pour passer « prêt ». */
export const REQUIRED_ANNOUNCEMENTS: readonly EventAnnouncementKind[] = ['teaser', 'launch', 'end'];

export function eventChecklist(
  e: EventCheckInput,
): { key: EventCheckKey; ok: boolean; detail?: string }[] {
  const mine = e.alerts.filter(
    (a) =>
      ('code' in a && a.code === e.code && a.kind !== 'not_ready') ||
      ('a' in a && (a.a === e.code || a.b === e.code)),
  );
  const content =
    e.type === 'esport'
      ? e.matches > 0 && e.teamCards > 0
      : e.type === 'thematic'
        ? !!e.config.pool &&
          e.config.pool.genres.length +
            e.config.pool.themes.length +
            e.config.pool.franchises.length +
            e.config.pool.platforms.length >
            0
        : !!e.config.goal;
  const missingAnn = REQUIRED_ANNOUNCEMENTS.filter((k) => !e.announcements.includes(k));
  return [
    {
      key: 'dates',
      ok: e.endsAt > e.startsAt && mine.length === 0,
      detail: mine.length ? mine.map(eventAlertText).join(' ') : undefined,
    },
    {
      key: 'content',
      ok: content,
      detail:
        e.type === 'esport'
          ? `${e.matches} match${e.matches > 1 ? 's' : ''}, ${e.teamCards} carte${e.teamCards > 1 ? 's' : ''} d’équipe`
          : undefined,
    },
    {
      key: 'visuals',
      ok: e.type !== 'esport' || (e.teamCards > 0 && e.teamCardsWithArt === e.teamCards),
      detail: e.type === 'esport' ? `${e.teamCardsWithArt}/${e.teamCards}` : undefined,
    },
    {
      key: 'rewards',
      ok: !!e.config.rewards.participation || e.config.rewards.tiers.length > 0,
    },
    {
      key: 'announcements',
      ok: missingAnn.length === 0,
      detail: missingAnn.length
        ? `Manque : ${missingAnn.map((k) => EVENT_ANNOUNCEMENT_LABELS[k]).join(', ')}`
        : undefined,
    },
    {
      key: 'approvals',
      ok: e.approvals >= EVENT_APPROVALS_REQUIRED,
      detail: e.approvals >= EVENT_APPROVALS_REQUIRED ? undefined : 'En attente',
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Passage automatique des statuts (job `event-lifecycle`).

/**
 * Statut suivant à l'heure `now` : programmé → en cours à l'ouverture, en cours → résultats à
 * la fermeture, résultats → terminé à la distribution des récompenses. Brouillon et prêt ne
 * bougent jamais seuls (« programmer » est une action d'admin).
 */
export function nextEventStatus(
  e: { status: EventStatus; startsAt: Date; endsAt: Date; rewardsAt: Date },
  now: Date,
): EventStatus {
  if (e.status === 'scheduled' && now >= e.startsAt) return now >= e.endsAt ? 'results' : 'active';
  if (e.status === 'active' && now >= e.endsAt) return 'results';
  if (e.status === 'results' && now >= e.rewardsAt) return 'ended';
  return e.status;
}

// ---------------------------------------------------------------------------------------------
// Export / import JSON (dupliquer un événement d'une année sur l'autre).

export const eventExportSchema = z
  .object({
    version: z.literal(1),
    type: z.enum(EVENT_TYPES),
    code: z.string().regex(/^[A-Z0-9-]{2,24}$/),
    name: z.string().min(1).max(80),
    description: z.string().max(600),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    rewardsAt: z.coerce.date(),
    config: eventConfigSchema,
    announcements: z
      .array(
        z
          .object({
            kind: z.enum(EVENT_ANNOUNCEMENT_KINDS),
            offsetHours: z.number(),
            text: z.string().min(1).max(500),
          })
          .strict(),
      )
      .max(20),
    matches: z
      .array(
        z
          .object({
            phase: z.string().min(1).max(40),
            startsAt: z.coerce.date(),
            teamA: z.string().min(1).max(60),
            teamB: z.string().min(1).max(60),
            outsider: z.enum(['a', 'b']).nullable(),
          })
          .strict(),
      )
      .max(200),
    collections: z
      .array(
        z
          .object({
            name: z.string().min(1).max(60),
            cards: z
              .array(
                z
                  .object({
                    name: z.string().min(1).max(60),
                    artworkRef: z.string().max(200).nullable(),
                  })
                  .strict(),
              )
              .max(40),
          })
          .strict(),
      )
      .max(12),
  })
  .strict();
export type EventExport = z.infer<typeof eventExportSchema>;

export interface EventPackSlot {
  /** Packs encore ouvrables aujourd'hui. */
  left: number;
  /** Packs offerts par jour. */
  total: number;
  /** Tous les packs du jour sont ouverts. */
  collected: boolean;
  /** Prochain pack si aucun n'est ouvrable, `null` si l'événement finit avant. */
  nextAt: Date | null;
}

/**
 * Pack du jour d'un événement (jour de Paris) : ce qu'il reste, et quand arrive le suivant.
 * Compte trop récent : rien à ouvrir avant l'ancienneté demandée, mais rien de « récupéré ».
 */
export function eventPackSlot(
  e: { dailyPacks: number; accountAgeDays: number; endsAt: Date },
  accountCreatedAt: Date,
  openedToday: number,
  now: Date,
): EventPackSlot {
  const total = e.dailyPacks;
  const collected = total > 0 && openedToday >= total;
  const allowedAt = new Date(accountCreatedAt.getTime() + e.accountAgeDays * 86_400_000);
  const tooNew = now < allowedAt;
  const left = tooNew ? 0 : Math.max(0, total - openedToday);
  const next = tooNew ? allowedAt : nextParisMidnight(now);
  return { left, total, collected, nextAt: left === 0 && next < e.endsAt ? next : null };
}

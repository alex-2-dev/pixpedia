import { z } from 'zod';
import { RARITY_KEYS, type Rarity } from './constants';

/**
 * Planificateur de saisons (spec §26.3 quinquies) : règles pures partagées par le back-office,
 * l'API et le job `season-lifecycle`. Statuts, alertes de la frise, liste de contrôle,
 * contraste des thèmes, factions et format d'export d'une saison.
 */

export const SEASON_STATUSES = [
  'draft',
  'ready',
  'scheduled',
  'active',
  'transition',
  'ended',
] as const;
export type SeasonStatus = (typeof SEASON_STATUSES)[number];

export const SEASON_STATUS_LABELS: Record<SeasonStatus, string> = {
  draft: 'Brouillon',
  ready: 'Prête',
  scheduled: 'Programmée',
  active: 'En cours',
  transition: 'Transition',
  ended: 'Terminée',
};

/** Une saison lancée a son set et ses taux verrouillés : seuls textes et visuels changent. */
export const isSeasonLocked = (status: SeasonStatus) =>
  status === 'active' || status === 'transition' || status === 'ended';

const DAY = 86_400_000;

// ---------------------------------------------------------------------------------------------
// Frise : chevauchements, trous, saison suivante pas prête.

export interface TimelineSeason {
  code: string;
  status: SeasonStatus;
  startsAt: Date;
  /** `null` : saison sans date de fin (S0). */
  endsAt: Date | null;
}

export type TimelineAlert =
  | { kind: 'overlap'; a: string; b: string }
  | { kind: 'open_ended'; a: string; b: string }
  | { kind: 'gap'; a: string; b: string; days: number }
  | { kind: 'not_ready'; code: string; days: number; critical: boolean };

/** Alerte « pas prête » à J−14, critique à J−3 (spec §26.3 quinquies). */
export const NOT_READY_WARN_DAYS = 14;
export const NOT_READY_CRITICAL_DAYS = 3;

export function timelineAlerts(seasons: readonly TimelineSeason[], now: Date): TimelineAlert[] {
  const sorted = [...seasons].sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
  const out: TimelineAlert[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (!a.endsAt) out.push({ kind: 'open_ended', a: a.code, b: b.code });
    else if (a.endsAt > b.startsAt) out.push({ kind: 'overlap', a: a.code, b: b.code });
    else if (b.startsAt.getTime() - a.endsAt.getTime() >= 60_000) {
      out.push({
        kind: 'gap',
        a: a.code,
        b: b.code,
        days: Math.round(((b.startsAt.getTime() - a.endsAt.getTime()) / DAY) * 10) / 10,
      });
    }
  }
  for (const s of sorted) {
    if (s.status !== 'draft' && s.status !== 'ready') continue;
    const days = (s.startsAt.getTime() - now.getTime()) / DAY;
    if (days <= NOT_READY_WARN_DAYS) {
      out.push({
        kind: 'not_ready',
        code: s.code,
        days: Math.max(0, Math.ceil(days)),
        critical: days <= NOT_READY_CRITICAL_DAYS,
      });
    }
  }
  return out;
}

export function timelineAlertText(a: TimelineAlert): string {
  switch (a.kind) {
    case 'overlap':
      return `${a.a} et ${a.b} se chevauchent.`;
    case 'open_ended':
      return `${a.a} n'a pas de date de fin alors que ${a.b} est prévue après.`;
    case 'gap':
      return `Trou de ${a.days.toLocaleString('fr-FR')} jour${a.days >= 2 ? 's' : ''} entre ${a.a} et ${a.b}.`;
    case 'not_ready':
      return `${a.code} commence dans ${a.days} jour${a.days >= 2 ? 's' : ''} et n'est pas programmée.`;
  }
}

/**
 * Bascule automatique (§26.3 quinquies) : à la date de début de la saison suivante, si elle
 * n'est pas programmée (liste de contrôle, 2 admins, remise à zéro de la bêta), la saison en
 * cours est prolongée d'une semaine. Jamais de trou.
 */
export const EXTENSION_DAYS = 7;

export function needsExtension(
  current: { status: SeasonStatus; endsAt: Date | null },
  next: { status: SeasonStatus; startsAt: Date; betaResetPending: boolean } | null,
  now: Date,
): boolean {
  if (!next || !current.endsAt) return false;
  if (current.status !== 'active' && current.status !== 'transition') return false;
  if (now < current.endsAt) return false;
  return next.status !== 'scheduled' || next.betaResetPending;
}

// ---------------------------------------------------------------------------------------------
// Liste de contrôle pour passer « prête ».

export const CHECK_KEYS = [
  'dates',
  'set',
  'simulation',
  'pass',
  'cosmetics',
  'announcements',
  'approvals',
] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

export const CHECK_LABELS: Record<CheckKey, string> = {
  dates: 'Dates valides, sans chevauchement',
  set: 'Set complet, répartition conforme',
  simulation: 'Simulation lancée, résultats dans les cibles',
  pass: 'Passe et missions remplis',
  cosmetics: 'Carte de saison et thème validés en aperçu',
  announcements: 'Annonces rédigées',
  approvals: 'Validée par 2 admins',
};

export interface CheckResult {
  key: CheckKey;
  ok: boolean;
  detail: string;
}

/** Répartition du set face à la cible `seasonSet.distribution` (100/90/70/40/20/8). */
export function setDistributionIssues(
  counts: Partial<Record<Rarity, number>>,
  target: Record<Rarity, number>,
): string[] {
  return RARITY_KEYS.flatMap((r) =>
    (counts[r] ?? 0) === target[r] ? [] : [`${r} : ${counts[r] ?? 0} au lieu de ${target[r]}`],
  );
}

export const ANNOUNCEMENT_KINDS = ['teaser', 'launch', 'end_reminder', 'recap'] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];
export const ANNOUNCEMENT_LABELS: Record<AnnouncementKind, string> = {
  teaser: 'Teaser (J−7, 3 HoF dévoilés)',
  launch: 'Lancement (Discord)',
  end_reminder: 'Rappel de fin (J−7)',
  recap: 'Récap de fin',
};
/** Date par défaut d'une annonce, en jours par rapport au début (teaser, lancement) ou à la fin. */
export const ANNOUNCEMENT_OFFSETS: Record<
  AnnouncementKind,
  { from: 'start' | 'end'; days: number }
> = {
  teaser: { from: 'start', days: -7 },
  launch: { from: 'start', days: 0 },
  end_reminder: { from: 'end', days: -7 },
  recap: { from: 'end', days: 0 },
};

/** Cible de la simulation : un régulier finit le set vers la semaine 8 sur 12 de jeu. */
export interface SimulationTarget {
  profile: string;
  /** Jour médian de fin du set, en part des jours de jeu (8/12 ≈ 0,67). */
  minShare: number;
  maxShare: number;
}

export interface SimulationResult {
  ranAt: string;
  profile: string;
  playDays: number;
  medianFinishDay: number | null;
  finishedShare: number;
}

export function simulationCheck(
  sim: SimulationResult | null,
  target: SimulationTarget,
  economyChangedAt: Date | null,
): { ok: boolean; detail: string } {
  if (!sim) return { ok: false, detail: 'Pas encore lancée.' };
  if (economyChangedAt && new Date(sim.ranAt) < economyChangedAt) {
    return { ok: false, detail: 'Réglages changés depuis : à relancer.' };
  }
  if (sim.medianFinishDay === null) {
    return { ok: false, detail: `Un ${sim.profile} médian ne finit pas le set.` };
  }
  const share = sim.medianFinishDay / sim.playDays;
  const week = Math.ceil(sim.medianFinishDay / 7);
  const ok = share >= target.minShare && share <= target.maxShare;
  return {
    ok,
    detail: `Un ${sim.profile} médian finit le jour ${sim.medianFinishDay} (semaine ${week}), cible ${Math.round(target.minShare * sim.playDays)} à ${Math.round(target.maxShare * sim.playDays)}.`,
  };
}

// ---------------------------------------------------------------------------------------------
// Thèmes d'interface : contraste AA et poids (§26.3 ter).

/** Jetons qu'un thème peut redéfinir (ceux de la DA Pixpedia, `styles.css`). */
export const THEME_TOKENS = ['ink', 'stone', 'shadow', 'parch', 'ash', 'rune', 'hard'] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];
export type ThemeVars = Partial<Record<ThemeToken, string>>;

export const PIXPEDIA_TOKENS: Record<ThemeToken, string> = {
  ink: '#120e1a',
  stone: '#1e1828',
  shadow: '#2e2639',
  parch: '#eadfc8',
  ash: '#a79db3',
  rune: '#4fe3d1',
  hard: '#0a0710',
};

const HEX = /^#[0-9a-f]{6}$/i;
export const themeVarsSchema = z
  .object(Object.fromEntries(THEME_TOKENS.map((t) => [t, z.string().regex(HEX).optional()])))
  .strict() as z.ZodType<ThemeVars>;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Rapport de contraste WCAG entre deux couleurs `#rrggbb`. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/**
 * Accent du thème décliné par faction (§26.3 quater) : la couleur du camp, éclaircie par pas
 * de 10 % vers le blanc tant qu'elle ne passe pas 4,5:1 sur le fond (ex. le bleu nuit Sega).
 */
export function factionAccent(color: string, ink: string): string {
  const mix = (t: number) =>
    '#' +
    [1, 3, 5]
      .map((i) => {
        const c = parseInt(color.slice(i, i + 2), 16);
        return Math.round(c + (255 - c) * t)
          .toString(16)
          .padStart(2, '0');
      })
      .join('');
  for (let t = 0; t <= 1; t += 0.1) {
    const c = mix(Math.min(1, t));
    if (contrastRatio(c, ink) >= AA_RATIO) return c;
  }
  return '#ffffff';
}

/** Paires texte / fond de l'interface, contrôlées à 4,5:1 (AA). */
const TEXT_PAIRS: [ThemeToken, ThemeToken][] = [
  ['parch', 'ink'],
  ['parch', 'stone'],
  ['ash', 'ink'],
  ['ash', 'stone'],
  ['rune', 'ink'],
];
export const AA_RATIO = 4.5;
export const THEME_MAX_BYTES = 300 * 1024;

export function themeContrastIssues(vars: ThemeVars): string[] {
  const t = { ...PIXPEDIA_TOKENS, ...vars };
  return TEXT_PAIRS.flatMap(([fg, bg]) => {
    const r = contrastRatio(t[fg], t[bg]);
    return r >= AA_RATIO ? [] : [`--${fg} sur --${bg} : ${r.toFixed(2)}:1 (4,5 attendu)`];
  });
}

// ---------------------------------------------------------------------------------------------
// Factions (§26.3 quater, CONSOLE WARS) : générique, réutilisable par toute saison.

/** Familles de plateformes (`platforms.family`) qui peuvent former une faction. */
export const FACTION_FAMILIES = ['nintendo', 'playstation', 'xbox', 'sega', 'pc'] as const;
export const MULTIPLATFORM = 'multi';

export interface FactionCandidate {
  cardId: number;
  score: number;
  /** Familles de plateformes du jeu (hors mobile et rétro). */
  families: string[];
}

/** Camp d'un jeu : la seule famille de ses plateformes, sinon « multiplateforme ». */
export function factionOf(families: readonly string[], factions: readonly string[]): string {
  const own = [...new Set(families)].filter((f) => factions.includes(f));
  return own.length === 1 ? own[0]! : MULTIPLATFORM;
}

/**
 * Set réparti par faction (CONSOLE WARS) : `quotas[slug]` cartes par camp et le reste en
 * multiplateforme, les plus prestigieuses d'abord. Rareté au rang relatif dans le camp, pour
 * que chaque camp ait ses HoF et ses Boss.
 */
export function generateFactionSet(
  candidates: readonly FactionCandidate[],
  quotas: Record<string, number>,
  distribution: Record<Rarity, number>,
): { cardId: number; number: number; rarity: Rarity; faction: string }[] {
  const factions = Object.keys(quotas).filter((k) => k !== MULTIPLATFORM);
  const byCamp = new Map<string, FactionCandidate[]>();
  for (const c of [...candidates].sort((a, b) => b.score - a.score || a.cardId - b.cardId)) {
    const camp = factionOf(c.families, factions);
    if (!(camp in quotas)) continue;
    const list = byCamp.get(camp) ?? [];
    if (list.length < quotas[camp]!) list.push(c);
    byCamp.set(camp, list);
  }
  const picked = [...byCamp.entries()].flatMap(([camp, list]) =>
    list.map((c, i) => ({ c, camp, place: i / list.length })),
  );
  picked.sort((a, b) => a.place - b.place || b.c.score - a.c.score || a.c.cardId - b.c.cardId);
  const out: { cardId: number; number: number; rarity: Rarity; faction: string }[] = [];
  let i = 0;
  for (const rarity of [...RARITY_KEYS].reverse()) {
    for (let k = 0; k < distribution[rarity] && i < picked.length; k++, i++) {
      out.push({
        cardId: picked[i]!.c.cardId,
        number: out.length + 1,
        rarity,
        faction: picked[i]!.camp,
      });
    }
  }
  return out;
}

export interface FactionPointsRules {
  seasonPack: number;
  factionCard: number;
  setComplete: number;
  frontMultiplier: number;
}

/** Points de faction d'une ouverture de pack de saison (cartes de son camp ×2 sur un « front »). */
export function factionPackPoints(
  rules: FactionPointsRules,
  ownCards: number,
  onFront: boolean,
): number {
  const base = rules.seasonPack + rules.factionCard * ownCards;
  return onFront ? base * rules.frontMultiplier : base;
}

/** Classement des factions en moyenne par joueur actif (équité entre camps de tailles différentes). */
export function factionStandings(
  rows: readonly { slug: string; points: number; activePlayers: number }[],
): { slug: string; points: number; activePlayers: number; average: number; rank: number }[] {
  return rows
    .map((r) => ({
      ...r,
      average: r.activePlayers ? Math.round((r.points / r.activePlayers) * 10) / 10 : 0,
    }))
    .sort((a, b) => b.average - a.average || b.points - a.points || a.slug.localeCompare(b.slug))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

// ---------------------------------------------------------------------------------------------
// Export / import JSON d'une saison (dupliquer, sauvegarder, préparer en local).

const factionSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]{1,30}$/),
    name: z.string().min(1).max(40),
    color: z.string().regex(HEX),
    emblem: z.string().max(40).default(''),
  })
  .strict();
export type SeasonFaction = z.infer<typeof factionSchema>;

export const cardDesignSchema = z
  .object({
    /** Deux lignes du titre de la carte de saison (« TESTEUR DE LA » / « PREMIÈRE HEURE »). */
    line1: z.string().min(1).max(30),
    line2: z.string().min(1).max(30),
    /** Ligne du terminal (« BETA_ACCESS GRANTED »). */
    terminal: z.string().max(40),
    /** Couleur d'accent (`#rrggbb`). */
    accent: z.string().regex(HEX),
  })
  .strict();
export type CardDesign = z.infer<typeof cardDesignSchema>;

export const seasonExportSchema = z
  .object({
    version: z.literal(1),
    code: z.string().regex(/^S\d{1,3}$/),
    number: z.number().int().min(0),
    name: z.string().min(1).max(60),
    description: z.string().max(2000).default(''),
    teaser: z.string().max(500).default(''),
    startsAt: z.string().datetime({ offset: true }),
    /** `null` : sans date de fin. */
    playDays: z.number().int().positive().nullable(),
    transitionDays: z.number().int().min(0).max(60),
    requiresBetaReset: z.boolean().default(false),
    /** Critères du set (générateur best-of, ou quotas par faction). */
    rules: z.record(z.string(), z.unknown()),
    economy: z.record(z.string(), z.unknown()).default({}),
    /** Set par id IGDB du jeu (portable d'une série à l'autre). */
    set: z
      .array(
        z
          .object({
            gameId: z.number().int().positive(),
            number: z.number().int().positive(),
            rarity: z.enum(RARITY_KEYS),
          })
          .strict(),
      )
      .max(1000),
    cardDesign: cardDesignSchema.nullable().default(null),
    theme: z
      .object({
        slug: z.string().regex(/^[a-z0-9-]{1,40}$/),
        name: z.string().min(1).max(40),
        vars: themeVarsSchema,
      })
      .strict()
      .nullable()
      .default(null),
    factions: z.array(factionSchema).max(8).default([]),
    fronts: z
      .array(z.object({ week: z.number().int().min(1).max(52), faction: z.string() }).strict())
      .max(52)
      .default([]),
    announcements: z
      .array(
        z
          .object({
            kind: z.enum(ANNOUNCEMENT_KINDS),
            title: z.string().min(1).max(120),
            body: z.string().min(1).max(2000),
          })
          .strict(),
      )
      .max(10)
      .default([]),
  })
  .strict();
export type SeasonExport = z.infer<typeof seasonExportSchema>;

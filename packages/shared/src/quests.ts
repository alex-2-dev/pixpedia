import { z } from 'zod';
import { FAMILY_KEYS } from './constants';

/**
 * XP de compte et quêtes (retours D3, D4).
 *
 * - Niveau de compte : XP gagnée par les missions et les quêtes, jamais par les messages
 *   Discord. Courbe `accountLevel` (réglage `account.xp`).
 * - Quêtes de compte (permanentes) : quêtes simples du jeu et quêtes Discord, vérifiées par le
 *   serveur (liaison, `/profil` passé par l'API interne, pronostic, bug confirmé). Les quêtes
 *   Discord ne se valident que sur le compte principal du groupe.
 * - Quêtes de saison : chaîne par semaine (réglage `quests.season`, par saison), XP de passe et
 *   jetons de saison.
 *
 * Tout se calcule depuis les données du jeu (`questStats`, `seasonQuestStats`) ; la récompense
 * se réclame une fois (`user_quests`).
 */

// ---------------------------------------------------------------------------------------------
// Niveau de compte.

export interface AccountXpRules {
  /** XP de compte par mission réussie. */
  dailyMission: number;
  weeklyMission: number;
  discoveryMission: number;
  /** XP pour passer du niveau 1 au 2, puis `levelStep` de plus à chaque niveau. */
  levelBase: number;
  levelStep: number;
  maxLevel: number;
}

/** XP à cumuler pour passer du niveau `level` au suivant. */
export function xpToNext(level: number, rules: AccountXpRules): number {
  return rules.levelBase + rules.levelStep * (level - 1);
}

/** Niveau (à partir de 1), XP dans le niveau et XP du niveau, pour un total d'XP. */
export function accountLevel(
  xp: number,
  rules: AccountXpRules,
): { level: number; into: number; need: number | null; xp: number } {
  let level = 1;
  let rest = Math.max(0, xp);
  while (level < rules.maxLevel && rest >= xpToNext(level, rules)) {
    rest -= xpToNext(level, rules);
    level++;
  }
  return {
    level,
    into: rest,
    need: level >= rules.maxLevel ? null : xpToNext(level, rules),
    xp: Math.max(0, xp),
  };
}

// ---------------------------------------------------------------------------------------------
// Quêtes de compte.

/** Mesures calculées par le serveur pour les quêtes de compte (`questStats`). */
export interface QuestStats {
  packs: number;
  tutorialDone: number;
  duelWins: number;
  recycled: number;
  forged: number;
  wishlist: number;
  friends: number;
  inClan: number;
  trades: number;
  missions: number;
  cards: number;
  seasonPacks: number;
  /** Compte principal de son groupe Discord (les quêtes Discord ne comptent que là). */
  discordPrimary: number;
  discordProfile: number;
  discordPrediction: number;
  discordBug: number;
}

export type QuestCategory = 'game' | 'discord';

export const QUEST_CATEGORY_LABELS: Record<QuestCategory, string> = {
  game: 'En jeu',
  discord: 'Discord',
};

export interface AccountQuest {
  code: string;
  category: QuestCategory;
  label: string;
  stat: keyof QuestStats;
  target: number;
  /** XP de compte par défaut (réglage `quests.accountXp`). */
  xp: number;
  /** Lien vers l'écran où la faire. */
  to?: string;
}

export const ACCOUNT_QUESTS: readonly AccountQuest[] = [
  {
    code: 'first_pack',
    category: 'game',
    label: 'Ouvrir ton premier pack',
    stat: 'packs',
    target: 1,
    xp: 50,
    to: '/',
  },
  {
    code: 'tutorial',
    category: 'game',
    label: 'Finir le tutoriel du duel',
    stat: 'tutorialDone',
    target: 1,
    xp: 100,
    to: '/combat',
  },
  {
    code: 'wishlist',
    category: 'game',
    label: 'Ajouter une carte à ta liste de souhaits',
    stat: 'wishlist',
    target: 1,
    xp: 30,
    to: '/catalogue',
  },
  {
    code: 'recycle_10',
    category: 'game',
    label: 'Transformer 10 doublons en éclats',
    stat: 'recycled',
    target: 10,
    xp: 50,
    to: '/codex/doublons',
  },
  {
    code: 'forge',
    category: 'game',
    label: 'Fabriquer une carte à la forge',
    stat: 'forged',
    target: 1,
    xp: 75,
  },
  {
    code: 'duel_win',
    category: 'game',
    label: 'Gagner un duel',
    stat: 'duelWins',
    target: 1,
    xp: 100,
    to: '/combat',
  },
  {
    code: 'friend',
    category: 'game',
    label: 'Ajouter un ami',
    stat: 'friends',
    target: 1,
    xp: 50,
    to: '/amis',
  },
  {
    code: 'season_packs_10',
    category: 'game',
    label: 'Ouvrir 10 packs de saison',
    stat: 'seasonPacks',
    target: 10,
    xp: 75,
    to: '/saison',
  },
  {
    code: 'packs_50',
    category: 'game',
    label: 'Ouvrir 50 packs',
    stat: 'packs',
    target: 50,
    xp: 100,
    to: '/',
  },
  {
    code: 'missions_10',
    category: 'game',
    label: 'Réussir 10 missions',
    stat: 'missions',
    target: 10,
    xp: 150,
  },
  {
    code: 'cards_100',
    category: 'game',
    label: 'Avoir 100 cartes différentes dans ton classeur',
    stat: 'cards',
    target: 100,
    xp: 150,
    to: '/codex',
  },
  {
    code: 'clan',
    category: 'game',
    label: 'Rejoindre un clan',
    stat: 'inClan',
    target: 1,
    xp: 75,
    to: '/clan',
  },
  {
    code: 'trade',
    category: 'game',
    label: 'Faire un échange',
    stat: 'trades',
    target: 1,
    xp: 100,
    to: '/echanges',
  },
  {
    code: 'duel_wins_10',
    category: 'game',
    label: 'Gagner 10 duels',
    stat: 'duelWins',
    target: 10,
    xp: 200,
    to: '/combat',
  },
  {
    code: 'packs_250',
    category: 'game',
    label: 'Ouvrir 250 packs',
    stat: 'packs',
    target: 250,
    xp: 250,
    to: '/',
  },
  {
    code: 'discord_link',
    category: 'discord',
    label: 'Lier ton compte Discord',
    stat: 'discordPrimary',
    target: 1,
    xp: 100,
    to: '/moi/comptes-lies',
  },
  {
    code: 'discord_profile',
    category: 'discord',
    label: 'Utiliser /profil sur le Discord',
    stat: 'discordProfile',
    target: 1,
    xp: 50,
  },
  {
    code: 'discord_prediction',
    category: 'discord',
    label: 'Participer à un pronostic d’événement',
    stat: 'discordPrediction',
    target: 1,
    xp: 75,
    to: '/evenements',
  },
  {
    code: 'discord_bug',
    category: 'discord',
    label: 'Signaler un bug confirmé (corrigé)',
    stat: 'discordBug',
    target: 1,
    xp: 150,
  },
];

export const ACCOUNT_QUESTS_BY_CODE = new Map(ACCOUNT_QUESTS.map((q) => [q.code, q]));

/** Valeur d'une mesure pour une quête : les quêtes Discord ne comptent que sur le principal. */
export function accountQuestValue(q: AccountQuest, stats: QuestStats): number {
  if (q.category === 'discord' && !stats.discordPrimary) return 0;
  return stats[q.stat];
}

// ---------------------------------------------------------------------------------------------
// Quêtes de saison.

export const SEASON_QUEST_METRICS = [
  'season_packs',
  'packs',
  'own_years',
  'own_family',
  'album',
  'duel_wins',
  'duel_wins_years',
  'recycled',
  'forged',
  'missions',
  'pass_tier',
  'predictions',
  'trades',
] as const;
export type SeasonQuestMetric = (typeof SEASON_QUEST_METRICS)[number];

export const SEASON_QUEST_METRIC_LABELS: Record<SeasonQuestMetric, string> = {
  season_packs: 'Packs de saison ouverts',
  packs: 'Packs ouverts (tous)',
  own_years: 'Jeux possédés sortis entre deux années',
  own_family: 'Cartes possédées d’une famille',
  album: 'Cartes de l’album de saison',
  duel_wins: 'Duels gagnés',
  duel_wins_years: 'Duels gagnés avec des cartes d’une époque',
  recycled: 'Doublons recyclés',
  forged: 'Cartes fabriquées',
  missions: 'Missions réussies',
  pass_tier: 'Palier du passe',
  predictions: 'Pronostics',
  trades: 'Échanges faits',
};

const year = z.number().int().min(1950).max(2100);

export const seasonQuestSchema = z
  .object({
    code: z.string().regex(/^[a-z0-9_]{1,40}$/),
    /** Semaine de déblocage (1 = semaine du lancement). */
    week: z.number().int().min(1).max(52),
    label: z.string().min(1).max(80),
    metric: z.enum(SEASON_QUEST_METRICS),
    target: z.number().int().min(1).max(100_000),
    /** `own_years`, `duel_wins_years` : années de sortie (incluses). `own_family` : famille. */
    from: year.optional(),
    to: year.optional(),
    family: z.enum(FAMILY_KEYS).optional(),
    passXp: z.number().int().min(0).max(10_000),
    tokens: z.number().int().min(0).max(10_000),
  })
  .strict()
  .refine((q) => q.metric !== 'own_family' || q.family, { message: 'famille manquante' })
  .refine(
    (q) =>
      (q.metric !== 'own_years' && q.metric !== 'duel_wins_years') ||
      (q.from !== undefined && q.to !== undefined && q.from <= q.to),
    { message: 'années manquantes ou inversées' },
  );
export type SeasonQuest = z.infer<typeof seasonQuestSchema>;

export const seasonQuestsSchema = z
  .array(seasonQuestSchema)
  .max(60)
  .refine((list) => new Set(list.map((q) => q.code)).size === list.length, {
    message: 'quête en double',
  });

/** Semaine de saison en cours (1 = semaine du lancement), d'après le début de la saison. */
export function seasonWeek(startsAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - startsAt.getTime()) / (7 * 86_400_000)) + 1);
}

/** Quêtes de saison débloquées à la semaine `week`. */
export function unlockedSeasonQuests(quests: readonly SeasonQuest[], week: number): SeasonQuest[] {
  return quests.filter((q) => q.week <= week);
}

/** Clé de mesure d'une quête de saison (les paramètres font partie de la mesure). */
export function seasonQuestKey(q: SeasonQuest): string {
  return q.metric === 'own_family'
    ? `${q.metric}:${q.family}`
    : q.metric === 'own_years' || q.metric === 'duel_wins_years'
      ? `${q.metric}:${q.from}-${q.to}`
      : q.metric;
}

/** Résumé de la chaîne : quêtes par semaine, XP et jetons en tout (aperçu du planificateur). */
export function seasonQuestsSummary(quests: readonly SeasonQuest[]) {
  const weeks = new Map<number, number>();
  for (const q of quests) weeks.set(q.week, (weeks.get(q.week) ?? 0) + 1);
  return {
    count: quests.length,
    weeks: [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([week, n]) => ({ week, n })),
    passXp: quests.reduce((a, q) => a + q.passXp, 0),
    tokens: quests.reduce((a, q) => a + q.tokens, 0),
  };
}

const q = (
  week: number,
  code: string,
  label: string,
  metric: SeasonQuestMetric,
  target: number,
  passXp: number,
  tokens: number,
  extra: Partial<Pick<SeasonQuest, 'from' | 'to' | 'family'>> = {},
): SeasonQuest => ({ code, week, label, metric, target, passXp, tokens, ...extra });

/**
 * Chaîne PRESS START (S0 bêta ; la S1 est CONSOLE WARS depuis le 06/12) : le jeu vidéo de
 * toutes les époques, l’arcade et le rétro. 3 quêtes par semaine sur 12 semaines, de plus en
 * plus longues.
 */
export const PRESS_START_QUESTS: SeasonQuest[] = [
  q(1, 'ps_w1_packs', 'Ouvre 10 packs de saison', 'season_packs', 10, 60, 20),
  q(1, 'ps_w1_retro', 'Possède 5 jeux sortis de 1985 à 1995', 'own_years', 5, 60, 20, {
    from: 1985,
    to: 1995,
  }),
  q(1, 'ps_w1_duel', 'Gagne un duel', 'duel_wins', 1, 60, 20),
  q(2, 'ps_w2_album', 'Ajoute 25 cartes à l’album de saison', 'album', 25, 70, 25),
  q(
    2,
    'ps_w2_retro_duels',
    'Gagne 3 duels avec des cartes rétro (avant 1996)',
    'duel_wins_years',
    3,
    80,
    30,
    { from: 1950, to: 1995 },
  ),
  q(2, 'ps_w2_missions', 'Réussis 5 missions', 'missions', 5, 70, 25),
  q(3, 'ps_w3_packs', 'Ouvre 30 packs de saison', 'season_packs', 30, 80, 30),
  q(3, 'ps_w3_arcade', 'Possède 10 cartes Action', 'own_family', 10, 70, 25, { family: 'action' }),
  q(3, 'ps_w3_recycle', 'Recycle 30 doublons', 'recycled', 30, 70, 25),
  q(4, 'ps_w4_80s', 'Possède 10 jeux des années 80', 'own_years', 10, 90, 30, {
    from: 1980,
    to: 1989,
  }),
  q(4, 'ps_w4_tier', 'Atteins le palier 8 du passe', 'pass_tier', 8, 80, 30),
  q(4, 'ps_w4_duels', 'Gagne 5 duels', 'duel_wins', 5, 90, 30),
  q(5, 'ps_w5_album', 'Ajoute 80 cartes à l’album de saison', 'album', 80, 100, 35),
  q(5, 'ps_w5_rpg', 'Possède 15 cartes RPG & Aventure', 'own_family', 15, 90, 30, {
    family: 'rpg',
  }),
  q(5, 'ps_w5_prediction', 'Fais un pronostic', 'predictions', 1, 80, 30),
  q(6, 'ps_w6_packs', 'Ouvre 80 packs de saison', 'season_packs', 80, 100, 40),
  q(6, 'ps_w6_90s', 'Possède 20 jeux des années 90', 'own_years', 20, 100, 40, {
    from: 1990,
    to: 1999,
  }),
  q(6, 'ps_w6_trade', 'Fais un échange', 'trades', 1, 90, 35),
  q(
    7,
    'ps_w7_retro_duels',
    'Gagne 8 duels avec des cartes rétro (avant 1996)',
    'duel_wins_years',
    8,
    120,
    45,
    { from: 1950, to: 1995 },
  ),
  q(7, 'ps_w7_forge', 'Fabrique une carte à la forge', 'forged', 1, 100, 40),
  q(7, 'ps_w7_missions', 'Réussis 25 missions', 'missions', 25, 110, 40),
  q(8, 'ps_w8_album', 'Ajoute 150 cartes à l’album de saison', 'album', 150, 130, 50),
  q(8, 'ps_w8_tier', 'Atteins le palier 20 du passe', 'pass_tier', 20, 120, 45),
  q(8, 'ps_w8_shooter', 'Possède 15 cartes Tir', 'own_family', 15, 110, 40, { family: 'tir' }),
  q(9, 'ps_w9_packs', 'Ouvre 150 packs de saison', 'season_packs', 150, 130, 50),
  q(9, 'ps_w9_old', 'Possède 10 jeux sortis avant 1985', 'own_years', 10, 130, 50, {
    from: 1950,
    to: 1984,
  }),
  q(9, 'ps_w9_duels', 'Gagne 15 duels', 'duel_wins', 15, 130, 50),
  q(10, 'ps_w10_album', 'Ajoute 220 cartes à l’album de saison', 'album', 220, 150, 60),
  q(10, 'ps_w10_recycle', 'Recycle 150 doublons', 'recycled', 150, 130, 50),
  q(10, 'ps_w10_predictions', 'Fais 3 pronostics', 'predictions', 3, 130, 50),
  q(11, 'ps_w11_tier', 'Atteins le palier 32 du passe', 'pass_tier', 32, 160, 60),
  q(
    11,
    'ps_w11_retro_duels',
    'Gagne 15 duels avec des cartes rétro (avant 1996)',
    'duel_wins_years',
    15,
    160,
    60,
    { from: 1950, to: 1995 },
  ),
  q(11, 'ps_w11_missions', 'Réussis 50 missions', 'missions', 50, 150, 60),
  q(12, 'ps_w12_album', 'Ajoute 300 cartes à l’album de saison', 'album', 300, 200, 80),
  q(12, 'ps_w12_packs', 'Ouvre 250 packs de saison', 'season_packs', 250, 180, 70),
  q(12, 'ps_w12_all_eras', 'Possède 60 jeux sortis de 1980 à 1999', 'own_years', 60, 180, 70, {
    from: 1980,
    to: 1999,
  }),
];

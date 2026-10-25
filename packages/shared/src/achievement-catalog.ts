/**
 * Succès du catalogue (retours D2), en plus des paliers par compteur (`achievements.ts`) :
 * catégories, icône pixel, description, récompense (titre, badge ou éclats), permanents ou de
 * saison (remis à zéro à chaque saison), et 5 secrets cachés jusqu'au déblocage.
 */
export const ACHIEVEMENT_CATEGORIES = [
  'collection',
  'rarity',
  'edition',
  'duel',
  'season',
  'social',
  'secret',
] as const;
export type AchievementCategory = (typeof ACHIEVEMENT_CATEGORIES)[number];

export const ACHIEVEMENT_CATEGORY_LABELS: Record<AchievementCategory, string> = {
  collection: 'Collection',
  rarity: 'Raretés',
  edition: 'Éditions',
  duel: 'Duel',
  season: 'Saison',
  social: 'Social',
  secret: 'Secrets',
};

/** Mesures calculées par le serveur pour le catalogue (`specialStats`). */
export interface SpecialStats {
  platformSets: number;
  boss: number;
  raritiesOwned: number;
  holo: number;
  fullart: number;
  threeEditions: number;
  bestWinStreak: number;
  lowDeckWins: number;
  tutorialDone: number;
  passDone: number;
  seasonSetDone: number;
  seasonTop100: number;
  activeWeeks: number;
  inClan: number;
  friends: number;
  discordLinked: number;
  midnightPack: number;
  ownsPong: number;
  bigRecycle: number;
  packsInADay: number;
  hofFirstPack: number;
}

export type AchievementReward =
  { kind: 'shards'; amount: number } | { kind: 'title'; label: string } | { kind: 'badge' };

export interface SpecialAchievement {
  code: string;
  category: AchievementCategory;
  /** Icône pixel (`AchievementIcon`). */
  icon: string;
  title: string;
  description: string;
  stat: keyof SpecialStats;
  target: number;
  reward: AchievementReward;
  /** De saison : remis à zéro à chaque saison. */
  seasonal?: boolean;
  /** Caché (« ??? ») tant qu'il n'est pas débloqué. */
  secret?: boolean;
}

export const SPECIAL_ACHIEVEMENTS: readonly SpecialAchievement[] = [
  // Collection
  {
    code: 'platform_complete',
    category: 'collection',
    icon: 'console',
    title: 'Fan de la plateforme',
    description: 'Avoir toutes les cartes d’une plateforme',
    stat: 'platformSets',
    target: 1,
    reward: { kind: 'title', label: 'Fan de la plateforme' },
  },
  // Raretés
  {
    code: 'first_boss',
    category: 'rarity',
    icon: 'skull',
    title: 'Premier Boss',
    description: 'Tirer une carte Boss',
    stat: 'boss',
    target: 1,
    reward: { kind: 'shards', amount: 20 },
  },
  {
    code: 'every_rarity',
    category: 'rarity',
    icon: 'rainbow',
    title: 'Arc-en-ciel',
    description: 'Avoir une carte de chaque rareté',
    stat: 'raritiesOwned',
    target: 6,
    reward: { kind: 'title', label: 'Arc-en-ciel' },
  },
  // Éditions
  {
    code: 'first_holo',
    category: 'edition',
    icon: 'sparkle',
    title: 'Premier Holo',
    description: 'Tirer une carte Holo',
    stat: 'holo',
    target: 1,
    reward: { kind: 'shards', amount: 20 },
  },
  {
    code: 'first_fullart',
    category: 'edition',
    icon: 'frame',
    title: 'Premier Full art',
    description: 'Tirer une carte Full art',
    stat: 'fullart',
    target: 1,
    reward: { kind: 'shards', amount: 30 },
  },
  {
    code: 'three_editions',
    category: 'edition',
    icon: 'stack',
    title: 'Trois visages',
    description: 'Avoir une même carte en 3 éditions',
    stat: 'threeEditions',
    target: 1,
    reward: { kind: 'badge' },
  },
  // Duel
  {
    code: 'tutorial_done',
    category: 'duel',
    icon: 'sword',
    title: 'Diplômé',
    description: 'Finir le tutoriel du duel',
    stat: 'tutorialDone',
    target: 1,
    reward: { kind: 'shards', amount: 10 },
  },
  {
    code: 'win_streak_10',
    category: 'duel',
    icon: 'flame',
    title: 'Invaincu',
    description: 'Gagner 10 duels d’affilée',
    stat: 'bestWinStreak',
    target: 10,
    reward: { kind: 'title', label: 'Invaincu' },
  },
  {
    code: 'low_deck_win',
    category: 'duel',
    icon: 'shield',
    title: 'Petits mais costauds',
    description: 'Gagner un duel sans poser de carte au-dessus de Combo',
    stat: 'lowDeckWins',
    target: 1,
    reward: { kind: 'badge' },
  },
  // Saison (remis à zéro à chaque saison)
  {
    code: 'season_pass',
    category: 'season',
    icon: 'ladder',
    title: 'Passe complet',
    description: 'Finir le passe de la saison',
    stat: 'passDone',
    target: 1,
    reward: { kind: 'shards', amount: 100 },
    seasonal: true,
  },
  {
    code: 'season_set',
    category: 'season',
    icon: 'album',
    title: 'Album complet',
    description: 'Finir le set de la saison',
    stat: 'seasonSetDone',
    target: 1,
    reward: { kind: 'badge' },
    seasonal: true,
  },
  {
    code: 'season_top100',
    category: 'season',
    icon: 'trophy',
    title: 'Top 100',
    description: 'Finir la saison dans le top 100',
    stat: 'seasonTop100',
    target: 1,
    reward: { kind: 'title', label: 'Top 100' },
    seasonal: true,
  },
  {
    code: 'season_13_weeks',
    category: 'season',
    icon: 'calendar',
    title: 'Toujours là',
    description: 'Ouvrir un pack chacune des 13 semaines de la saison',
    stat: 'activeWeeks',
    target: 13,
    reward: { kind: 'badge' },
    seasonal: true,
  },
  // Social
  {
    code: 'join_clan',
    category: 'social',
    icon: 'banner',
    title: 'En bande',
    description: 'Rejoindre un clan',
    stat: 'inClan',
    target: 1,
    reward: { kind: 'shards', amount: 15 },
  },
  {
    code: 'friends_5',
    category: 'social',
    icon: 'heart',
    title: 'Bien entouré',
    description: 'Avoir 5 amis',
    stat: 'friends',
    target: 5,
    reward: { kind: 'shards', amount: 20 },
  },
  {
    code: 'link_discord',
    category: 'social',
    icon: 'chat',
    title: 'Sur le serveur',
    description: 'Lier son compte Discord',
    stat: 'discordLinked',
    target: 1,
    reward: { kind: 'shards', amount: 15 },
  },
  // Secrets
  {
    code: 'midnight_pack',
    category: 'secret',
    icon: 'moon',
    title: 'Douze coups',
    description: 'Ouvrir un pack à minuit pile',
    stat: 'midnightPack',
    target: 1,
    reward: { kind: 'badge' },
    secret: true,
  },
  {
    code: 'own_pong',
    category: 'secret',
    icon: 'paddle',
    title: 'Aux origines',
    description: 'Avoir la carte Pong',
    stat: 'ownsPong',
    target: 1,
    reward: { kind: 'title', label: 'Archéologue' },
    secret: true,
  },
  {
    code: 'big_recycle',
    category: 'secret',
    icon: 'recycle',
    title: 'Grand ménage',
    description: 'Transformer 1 000 doublons',
    stat: 'bigRecycle',
    target: 1000,
    reward: { kind: 'badge' },
    secret: true,
  },
  {
    code: 'packs_in_a_day',
    category: 'secret',
    icon: 'lightning',
    title: 'Frénésie',
    description: 'Ouvrir 50 packs dans la même journée',
    stat: 'packsInADay',
    target: 50,
    reward: { kind: 'badge' },
    secret: true,
  },
  {
    code: 'hof_first_pack',
    category: 'secret',
    icon: 'crown',
    title: 'Né sous une bonne étoile',
    description: 'Tirer un Hall of Fame dans son tout premier pack',
    stat: 'hofFirstPack',
    target: 1,
    reward: { kind: 'title', label: 'Chanceux' },
    secret: true,
  },
  {
    code: 'every_category',
    category: 'collection',
    icon: 'star',
    title: 'Touche-à-tout',
    description: 'Avoir 100 cartes, un Boss et un Holo',
    stat: 'boss',
    target: 1,
    reward: { kind: 'shards', amount: 25 },
  },
];

/** Code de stockage (`user_achievements.metric`) ; palier = numéro de saison si de saison. */
export const specialKey = (code: string) => `special:${code}`;

/**
 * Succès du catalogue atteints et pas encore enregistrés (`have` : `metric:tier` déjà notés).
 * `seasonNumber` : saison en cours (palier des succès de saison), `null` hors saison.
 */
export function newSpecialAchievements(
  stats: SpecialStats & { cards?: number },
  have: ReadonlySet<string>,
  seasonNumber: number | null,
): SpecialAchievement[] {
  return SPECIAL_ACHIEVEMENTS.filter((a) => {
    if (a.seasonal && seasonNumber === null) return false;
    const tier = a.seasonal ? seasonNumber! : 0;
    if (have.has(`${specialKey(a.code)}:${tier}`)) return false;
    if (a.code === 'every_category') {
      return (stats.cards ?? 0) >= 100 && stats.boss >= 1 && stats.holo >= 1;
    }
    return stats[a.stat] >= a.target;
  });
}

/** Vue d'un succès pour la page : progression, et « ??? » pour un secret pas encore débloqué. */
export function specialView(a: SpecialAchievement, value: number, done: boolean) {
  const hidden = a.secret && !done;
  return {
    code: a.code,
    category: a.category,
    icon: hidden ? 'lock' : a.icon,
    title: hidden ? '???' : a.title,
    description: hidden ? 'Succès secret' : a.description,
    reward: hidden ? null : a.reward,
    seasonal: !!a.seasonal,
    secret: !!a.secret,
    progress: hidden ? null : { value: Math.min(value, a.target), target: a.target },
    done,
  };
}

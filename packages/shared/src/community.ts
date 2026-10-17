import { z } from 'zod';

/**
 * Communauté (lot 5, spec §25) : profils publics, amis, fil d'activité, clans. Aucun texte libre
 * (§25.1) : tout ce qu'un joueur montre aux autres se choisit dans des listes.
 */

/** Bibliothèque d'avatars pixel (gratuits) ; les avatars de saison s'y ajoutent (`S0:avatar:4`). */
export const BASE_AVATARS = [
  'logo',
  'pad',
  'cartridge',
  'joystick',
  'sword',
  'shield',
  'crown',
  'ghost',
  'skull',
  'star',
  'heart',
  'coin',
] as const;
export type BaseAvatar = (typeof BASE_AVATARS)[number];

export const AVATAR_COLORS = [
  '#4FE3D1',
  '#3D8BFF',
  '#A05CFF',
  '#FF8A3D',
  '#3FB27F',
  '#FF5C7A',
  '#F2C94C',
  '#EADFC8',
] as const;

export const PROFILE_PRIVACY = ['public', 'friends', 'private'] as const;
export type ProfilePrivacy = (typeof PROFILE_PRIVACY)[number];

export const SHOWCASE_SIZE = 6;

/** Lien entre celui qui regarde et le profil regardé. */
export type ProfileRelation = 'self' | 'friend' | 'none' | 'blocked';

/**
 * Ce que voit le visiteur : `full` (vitrine, stats, comparaison), `card` (pseudo, avatar et titre
 * seulement, pour pouvoir demander en ami) ou `hidden` (blocage : le profil n'existe pas pour lui).
 */
export function profileVisibility(
  privacy: ProfilePrivacy,
  relation: ProfileRelation,
): 'full' | 'card' | 'hidden' {
  if (relation === 'blocked') return 'hidden';
  if (relation === 'self' || privacy === 'public') return 'full';
  if (privacy === 'friends' && relation === 'friend') return 'full';
  return 'card';
}

/** Titres gagnés en jouant (le joueur en affiche un, ou un titre de saison). */
export const EARNED_TITLES = [
  { id: 'rookie', label: 'Nouvelle recrue', check: () => true },
  { id: 'collector', label: 'Collectionneur', check: (s: TitleStats) => s.cards >= 100 },
  { id: 'archivist', label: 'Archiviste', check: (s: TitleStats) => s.cards >= 500 },
  { id: 'curator', label: 'Conservateur', check: (s: TitleStats) => s.cards >= 1500 },
  { id: 'legend-hunter', label: 'Chasseur de légendes', check: (s: TitleStats) => s.hof >= 1 },
  { id: 'pantheon', label: 'Panthéon', check: (s: TitleStats) => s.hof >= 10 },
  { id: 'completionist', label: 'Complétiste', check: (s: TitleStats) => s.setsDone >= 5 },
  { id: 'duelist', label: 'Duelliste', check: (s: TitleStats) => s.duelWins >= 10 },
  { id: 'champion', label: 'Champion de l’arène', check: (s: TitleStats) => s.duelWins >= 100 },
] as const;

export interface TitleStats {
  cards: number;
  hof: number;
  setsDone: number;
  duelWins: number;
}

export function earnedTitles(stats: TitleStats): { ref: string; label: string }[] {
  return EARNED_TITLES.filter((t) => t.check(stats)).map((t) => ({
    ref: `earned:${t.id}`,
    label: t.label,
  }));
}

/** Libellé d'un cosmétique de saison (`S0:title:12` → « Titre de la saison S0 »). */
export function seasonCosmeticLabel(ref: string): string | null {
  const m = /^(S\d+):(title|avatar|badge|frame):(\d+)$/.exec(ref);
  if (!m) return null;
  const what = { title: 'Titre', avatar: 'Avatar', badge: 'Badge', frame: 'Cadre' }[
    m[2] as 'title'
  ];
  return `${what} de la saison ${m[1]} (palier ${m[3]})`;
}

export const profileUpdateSchema = z
  .object({
    avatar: z.string().min(1).max(40),
    avatarColor: z.enum(AVATAR_COLORS),
    titleRef: z.string().max(60).nullable(),
    privacy: z.enum(PROFILE_PRIVACY),
    hideActivity: z.boolean(),
    showcase: z.array(z.number().int().positive()).max(SHOWCASE_SIZE),
  })
  .strict();
export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

/** Amis (§25.3) : 200 au plus, demandes comprises. */
export const FRIENDS_MAX = 200;

/** Types de notification (centre de notifications). */
export const NOTIFICATION_KINDS = [
  'friend_request',
  'friend_accepted',
  'duel_challenge',
  'clan_invite',
  'clan_join',
  'reaction',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Réactions prédéfinies du fil (§25.5) : une par joueur et par entrée. */
export const REACTIONS = [
  { key: 'fire', label: '🔥' },
  { key: 'gg', label: 'GG' },
  { key: 'crown', label: '👑' },
  { key: 'wow', label: '😱' },
  { key: 'salute', label: '🫡' },
] as const;
export type ReactionKey = (typeof REACTIONS)[number]['key'];
export const REACTION_KEYS = REACTIONS.map((r) => r.key) as [ReactionKey, ...ReactionKey[]];

export const FEED_SCOPES = ['friends', 'clan', 'global'] as const;
export type FeedScope = (typeof FEED_SCOPES)[number];
/** Le fil global ne montre que les tirages Boss final et Hall of Fame. */
export const GLOBAL_FEED_KINDS = ['drop_hof', 'drop_final'] as const;

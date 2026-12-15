import { SPECIAL_ACHIEVEMENTS } from './achievement-catalog';
import { z } from 'zod';
import { shopCosmeticName } from './shop-cosmetics';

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

export const AVATAR_SOURCES = ['icon', 'card', 'upload'] as const;
export type AvatarSource = (typeof AVATAR_SOURCES)[number];

export const PROFILE_PRIVACY = ['public', 'friends', 'private'] as const;
export type ProfilePrivacy = (typeof PROFILE_PRIVACY)[number];

export const SHOWCASE_SIZE = 6;
/** Vitrine la plus grande possible (abonnés Pixpedia+, réglage `subscription.showcaseSize`). */
export const SHOWCASE_MAX = 12;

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

const KIND_LABEL: Record<string, string> = {
  title: 'Titre',
  avatar: 'Avatar',
  badge: 'Badge',
  frame: 'Cadre',
  background: 'Fond',
  cardBack: 'Dos de carte',
  reaction: 'Réaction',
  seasonCard: 'Carte de saison',
  seasonCardHolo: 'Carte de saison holo',
};
const TIER_LABEL: Record<string, string> = {
  bronze: 'Bronze',
  silver: 'Argent',
  gold: 'Or',
  goldFast: 'Or rapide',
};
const DUEL_LABEL: Record<string, string> = {
  bronze: 'Bronze',
  silver: 'Argent',
  gold: 'Or',
  platinum: 'Platine',
  diamond: 'Diamant',
  master: 'Maître',
  legend: 'Légende',
};
/** Nom d'un type de cosmétique (« Cadre », « Fond de profil »…). */
export const kindLabel = (k: string | undefined) => (k && KIND_LABEL[k]) || 'Cosmétique';
const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

/**
 * Libellé d'un cosmétique : de saison (`S0:title:12`), du coffre de clan
 * (`clan:TAG:2026-10-19:badge`) ou du classement mensuel des clans (`clan:2026-10:title:1`).
 */
export function cosmeticLabel(ref: string): string | null {
  // Titre ou badge d'un succès du catalogue (retours D2).
  const ach = /^achievement:([\w-]+)$/.exec(ref);
  if (ach) {
    const a = SPECIAL_ACHIEVEMENTS.find((x) => x.code === ach[1]);
    if (a) return a.reward.kind === 'title' ? a.reward.label : `Badge « ${a.title} »`;
  }
  let m = /^(S\d+):(title|avatar|badge|frame|background|cardBack|reaction):(\d+)$/.exec(ref);
  if (m) return `${kindLabel(m[2])} de la saison ${m[1]} (palier ${m[3]})`;
  // Titre de saison : son texte est dans la référence.
  m = /^S\d+:title:(.+)$/.exec(ref);
  if (m) return m[1]!;
  // Titre acheté en Octets (chantier B) : son texte aussi.
  m = /^shop:title:(.+)$/.exec(ref);
  if (m) return m[1]!;
  // Objet de profil acheté en Octets (12/12) : nom du catalogue.
  const shop = shopCosmeticName(ref);
  if (shop) return shop;
  m = /^(S\d+):(bronze|silver|gold|goldFast):(\w+)$/.exec(ref);
  if (m) return `${kindLabel(m[3])} ${TIER_LABEL[m[2]!]} du set ${m[1]}`;
  m = /^(S\d+):seasonCard$/.exec(ref);
  if (m) return `Carte de saison ${m[1]}`;
  m = /^(S\d+):seasonCardHolo:(\d+)$/.exec(ref);
  if (m) return `Carte de saison ${m[1]} holo n° ${m[2]}`;
  m = /^(S\d+):duel:(\w+):(\w+)$/.exec(ref);
  if (m) return `${kindLabel(m[3])} de duel ${DUEL_LABEL[m[2]!] ?? m[2]} (${m[1]})`;
  m = /^(S\d+):rank:(\w+)$/.exec(ref);
  if (m) return `${kindLabel(m[2])} du classement ${m[1]}`;
  m = /^(S\d+):faction:([\w-]+):(\w+)$/.exec(ref);
  if (m) return `${kindLabel(m[3])} du camp vainqueur (${m[1]})`;
  m = /^event:([\w-]+):(\d+):(\w+)$/.exec(ref);
  if (m) return `${kindLabel(m[3])} de l’événement ${m[1]}`;
  m = /^clan:([A-Z0-9]{3,4}):(\d{4})-(\d{2})-(\d{2}):(\w+)$/.exec(ref);
  if (m)
    return `${KIND_LABEL[m[5]!] ?? 'Cosmétique'} du coffre ${m[1]} (semaine du ${m[4]}/${m[3]})`;
  if (ref === 'referral:recruit:title') return 'Recrue';
  m = /^referral:tier:(\d+):(\w+)$/.exec(ref);
  if (m)
    return m[2] === 'title'
      ? 'Ambassadeur'
      : `${KIND_LABEL[m[2]!] ?? 'Cosmétique'} de parrain (${m[1]} filleuls)`;
  m = /^clan:(\d{4})-(\d{2}):(\w+):(\d+)$/.exec(ref);
  if (m) {
    const month = `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
    if (m[3] === 'title') return `Clan champion ${/^[aeiouéo]/.test(month) ? 'd’' : 'de '}${month}`;
    return `${KIND_LABEL[m[3]!] ?? 'Cosmétique'} du classement des clans (${month}, ${m[4] === '1' ? '1er' : `${m[4]}e`})`;
  }
  return null;
}

/** Libellé toujours lisible : jamais la référence brute (`S0:bronze:badge`) à l'écran. */
export function cosmeticName(ref: string, kind?: string): string {
  return cosmeticLabel(ref) ?? kindLabel(kind ?? ref.split(':').at(-1));
}

export const profileUpdateSchema = z
  .object({
    avatar: z.string().min(1).max(40),
    avatarColor: z.enum(AVATAR_COLORS),
    /** Photo de profil : avatar pixel, une de ses cartes (exemplaire), ou l'image importée. */
    avatarSource: z.enum(AVATAR_SOURCES).default('icon'),
    avatarCopyId: z.number().int().positive().nullable().default(null),
    titleRef: z.string().max(60).nullable(),
    /** Objets achetés en Octets (12/12) : absent = inchangé, `null` = retiré. */
    frameRef: z.string().max(60).nullable().optional(),
    backgroundRef: z.string().max(60).nullable().optional(),
    cardBackRef: z.string().max(60).nullable().optional(),
    privacy: z.enum(PROFILE_PRIVACY),
    hideActivity: z.boolean(),
    /** Mention Discord sur les grosses cartes : `null` = suivre la confidentialité. */
    discordMention: z.boolean().nullable().default(null),
    showcase: z.array(z.number().int().positive()).max(SHOWCASE_MAX),
  })
  .strict();
export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

/** Serveur Discord officiel (06/12) ; `DISCORD_INVITE_URL` le remplace s'il est réglé. */
export const DISCORD_INVITE = 'https://discord.gg/kHtBhd982v';

/** Amis (§25.3) : 200 au plus, demandes comprises. */
export const FRIENDS_MAX = 200;

/** Types de notification (centre de notifications). */
export const NOTIFICATION_KINDS = [
  'friend_request',
  'friend_accepted',
  'duel_challenge',
  'clan_invite',
  'clan_join',
  'clan_request',
  'avatar_rejected',
  'trade_offer',
  'trade_accepted',
  'trade_declined',
  'gift_received',
  'achievement',
  'market_sold',
  'event_rewards',
  'event_result',
  'referral',
  'reaction',
  'beta_reset_soon',
  'season_packs',
  'season_tokens',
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

/**
 * Mention Discord dans #drops (26/10) : le choix du joueur, sinon sa confidentialité (mention
 * seulement si le profil est public). La mention montre son Discord, jamais son pseudo de jeu
 * si le profil n'est pas public.
 */
export function wantsDropMention(privacy: string, setting: boolean | null | undefined): boolean {
  return setting ?? privacy === 'public';
}

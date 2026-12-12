import type { EditionView } from './editions';
import { z } from 'zod';
import { FAMILY_KEYS, GAME_STATUSES, RARITY_KEYS } from './constants';
import { FINISHES } from './finishes';
import { SET_TYPE_KEYS } from './progression';

export const raritySchema = z.enum(RARITY_KEYS);
export const finishSchema = z.enum(FINISHES);
export const familySchema = z.enum(FAMILY_KEYS);
export const gameStatusSchema = z.enum(GAME_STATUSES);

/** Query de `GET /games`. */
export const gamesSearchQuerySchema = z.object({
  search: z.string().trim().min(2).max(100),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type GamesSearchQuery = z.infer<typeof gamesSearchQuerySchema>;

export const cardDtoSchema = z.object({
  cardId: z.number().int(),
  seriesCode: z.string(),
  rarity: raritySchema,
  rarityLabel: z.string(),
  rarityColor: z.string().nullable(),
  cost: z.number().int(),
  family: familySchema,
  familyLabel: z.string(),
  atk: z.number().int(),
  def: z.number().int(),
  hp: z.number().int(),
  spd: z.number().int(),
  scoreAtPrint: z.number(),
});
export type CardDto = z.infer<typeof cardDtoSchema>;

export const gameDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  slug: z.string(),
  releaseYear: z.number().int().nullable(),
  coverUrl: z.string().nullable(),
  developer: z.string().nullable(),
  totalRating: z.number().nullable(),
  totalRatingCount: z.number().int(),
  card: cardDtoSchema.nullable(),
});
export type GameDto = z.infer<typeof gameDtoSchema>;

export const gamesSearchResponseSchema = z.object({ games: z.array(gameDtoSchema) });
export type GamesSearchResponse = z.infer<typeof gamesSearchResponseSchema>;

/** URL d'une jaquette IGDB (gabarit `t_cover_big` par défaut). */
export function igdbCoverUrl(imageId: string, size = 't_cover_big'): string {
  return `https://images.igdb.com/igdb/image/upload/${size}/${imageId}.jpg`;
}

/* ---------- Comptes (email + mot de passe, 15 ans minimum) ---------- */

export const MIN_AGE = 15;

const emailSchema = z.string().trim().toLowerCase().pipe(z.email()).pipe(z.string().max(254));

/** Mot de passe oublié (26/10) : demande du lien, puis nouveau mot de passe. */
export const passwordResetSchema = z.object({ email: emailSchema }).strict();
export const passwordResetConfirmSchema = z
  .object({
    token: z.string().min(20).max(200),
    password: z.string().min(10).max(200),
  })
  .strict();

export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{3,20}$/, '3 à 20 caractères : lettres, chiffres, _ et -'),
  email: emailSchema,
  password: z.string().min(10).max(200),
  /** Pays déclaré (ISO 3166-1 alpha-2), utilisé plus tard pour les fonctions payantes (spec §17.9). */
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  /** Case « J'ai 15 ans ou plus ». */
  ageConfirmed: z.literal(true),
  /** Case « J'accepte les CGU ». */
  termsAccepted: z.literal(true),
  /** Code d'invitation, demandé pendant la bêta fermée (`REGISTRATION_MODE=invite`). */
  inviteCode: z.string().trim().toUpperCase().max(40).optional(),
  /** Code de parrainage (lot 8), facultatif. */
  referralCode: z.string().trim().toUpperCase().max(12).optional(),
  /** Empreinte d'appareil hachée par le navigateur (anti-abus du parrainage). */
  device: z
    .string()
    .regex(/^[a-f0-9]{16,64}$/)
    .optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
  device: z
    .string()
    .regex(/^[a-f0-9]{16,64}$/)
    .optional(),
});

/* ---------- Packs et collection ---------- */

export const openPackSchema = z.object({
  packTypeId: z.number().int().positive(),
  idempotencyKey: z.uuid(),
  /** Payer en éclats un pack standard quand le stock est vide. */
  useShards: z.boolean().default(false),
});

/** Plusieurs packs du même type d'un coup (« Ouvrir 5 », « Tout ouvrir ») : une clé par pack. */
export const openPackBatchSchema = z.object({
  packTypeId: z.number().int().positive(),
  idempotencyKeys: z
    .array(z.uuid())
    .min(1)
    .max(20)
    .refine((keys) => new Set(keys).size === keys.length, 'clés en double'),
  useShards: z.boolean().default(false),
});

export const recycleSchema = z.object({
  cardId: z.number().int().positive(),
  finish: finishSchema,
  /** Exemplaires liés : transformés en éclats liés. */
  isBound: z.boolean().default(false),
  /** Édition Combat : même carte et finition, mais exemplaires distincts. */
  combat: z.boolean().default(false),
  /** Variante VIP (pack abonné) : exemplaires distincts aussi. */
  vip: z.boolean().default(false),
  /**
   * Exemplaire précis (fiche carte) : le serveur en tire finition, liaison et Combat, pour ne
   * jamais viser une autre ligne de la même carte (Combat, événement, forge).
   */
  copyId: z.number().int().positive().optional(),
  /** Exemplaires à transformer ; un exemplaire est toujours gardé. */
  quantity: z.number().int().positive(),
  /** Contre les doubles clics : même clé = même résultat, rien de recyclé deux fois. */
  idempotencyKey: z.uuid(),
});

/** « Garder 1 exemplaire de chaque, transformer le reste », éventuellement par rareté. */
export const recycleDuplicatesSchema = z.object({
  rarities: z.array(raritySchema).max(6).optional(),
  idempotencyKey: z.uuid(),
});

export const duplicatesQuerySchema = z.object({
  /** Raretés séparées par des virgules (ex. « starter,bonus »). */
  rarity: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',') : undefined))
    .pipe(z.array(raritySchema).optional()),
});

/** « Garder pour échange » : nombre de doublons marqués disponibles à l'échange. */
export const tradeMarkSchema = z.object({
  cardId: z.number().int().positive(),
  finish: finishSchema,
  /** Édition Combat : exemplaires distincts des classiques. */
  combat: z.boolean().default(false),
  /** Exemplaire précis (fiche carte), comme pour le recyclage. */
  copyId: z.number().int().positive().optional(),
  quantity: z.number().int().min(0),
});

export const setsQuerySchema = z.object({
  type: z.enum(SET_TYPE_KEYS),
  search: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['progress', 'size', 'name']).default('progress'),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export const setCardsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(60),
  missing: z.enum(['all', 'owned', 'missing']).default('all'),
});

/** « Dans quels sets est ce jeu ? » (liste des sets). */
export const setSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
});

/* ---------- Vue d'une carte (tous les écrans du jeu) ---------- */

/** Sceau d'une Édition Saison : code, numéro et taille du set de la saison. */
export interface SeasonSeal {
  code: string;
  number: number;
  cards: number;
  /** Nom de la saison (« PRESS START », « CONSOLE WARS ») : visuels du pack et de la page. */
  name?: string;
  /** Thème de la saison (`seasons.theme_slug`) : visuels de saison (pack, édition, dos). */
  theme?: string;
}

export interface CardView {
  cardId: number;
  gameId: number;
  /** Numéro affiché, ex. « #0655 ». */
  number: string;
  seriesCode: string;
  name: string;
  year: number | null;
  /** Plateforme principale (abréviation), `null` si inconnue. */
  platform: string | null;
  rarity: z.infer<typeof raritySchema>;
  rarityLabel: string;
  cost: number;
  family: z.infer<typeof familySchema>;
  familyLabel: string;
  atk: number;
  def: number;
  hp: number;
  spd: number;
  coverUrl: string | null;
  /** Contenu additionnel : « dlc » ou « expansion », `null` pour un jeu. */
  addon: 'dlc' | 'expansion' | null;
  /** Jeu principal d'un DLC ou d'une extension, avec sa carte s'il en a une. */
  parentGame: { name: string; cardId: number | null } | null;
  /**
   * Édition de cet exemplaire (remake, remaster, portage), `null` pour l'original : jaquette,
   * année et plateforme ci-dessus sont alors celles de l'édition (spec §3.3 bis).
   */
  edition?: EditionView | null;
  /** Édition affichée au choix du joueur (« Afficher comme »), absente pour la carte d'origine. */
  lookGameId?: number | null;
  /** Édition Saison (carte tirée dans un pack de saison, liée), `null` sinon. */
  season?: SeasonSeal | null;
}

/** Numéro de collection affiché sur la carte, ex. 655 → « #0655 ». */
export function cardNumber(number: number): string {
  return `#${String(number).padStart(4, '0')}`;
}

/* ---------- Réglages du profil et annonces ---------- */

export const settingsSchema = z
  .object({
    reducedMotion: z.boolean(),
    /** Recycler automatiquement les doublons Starter à leur révélation (désactivé par défaut). */
    autoRecycleStarter: z.boolean(),
  })
  .partial();

export const hofDropsQuerySchema = z.object({
  /** Ne renvoie que les annonces postérieures (ISO 8601). */
  since: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

/* ---------- Modération (spec §4.4) ---------- */

export const REPORT_REASONS = ['sexual', 'cover', 'wrong_info', 'other'] as const;
export const REPORT_REASON_LABELS: Record<(typeof REPORT_REASONS)[number], string> = {
  sexual: 'Contenu sexuel ou inapproprié',
  cover: 'Jaquette suggestive ou choquante',
  wrong_info: 'Information fausse (nom, date, rareté…)',
  other: 'Autre',
};
/** Signalements de joueurs différents qui mettent un jeu en quarantaine automatiquement. */
export const REPORT_QUARANTINE_THRESHOLD = 3;

export const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  comment: z.string().trim().max(500).optional(),
});

export const MODERATION_ACTIONS = [
  'approve',
  'quarantine',
  'exclude',
  'unblock',
  'hide_cover',
  'show_cover',
  'dismiss',
] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const moderationDecisionSchema = z.object({
  action: z.enum(MODERATION_ACTIONS),
  reason: z.string().trim().max(300).optional(),
});

export const cardReviewSchema = z.object({
  cardId: z.number().int().positive(),
  verdict: z.enum(['ok', 'problem']),
  reason: z.string().trim().max(300).optional(),
});

/* ---------- Bêta fermée (phase 7) ---------- */

export const FEEDBACK_KINDS = ['bug', 'idea', 'balance', 'other'] as const;
export const FEEDBACK_KIND_LABELS: Record<(typeof FEEDBACK_KINDS)[number], string> = {
  bug: 'Un bug',
  idea: 'Une idée',
  balance: 'L’équilibrage (raretés, packs, éclats)',
  other: 'Autre chose',
};

export const feedbackSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  message: z.string().trim().min(3).max(2000),
  page: z.string().trim().max(200).optional(),
});

export const inviteCreateSchema = z.object({
  /** Nombre d'inscriptions possibles avec ce code. */
  maxUses: z.number().int().min(1).max(500).default(1),
  /** Validité en jours ; sans valeur, pas d'expiration. */
  days: z.number().int().min(1).max(365).optional(),
  note: z.string().trim().max(100).optional(),
});

export const deleteAccountSchema = z.object({
  password: z.string().min(1).max(200),
});

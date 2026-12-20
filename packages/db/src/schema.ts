import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  char,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Preferences, FinishOdds, RarityParams, SlotOdds } from '@pixpedia/shared';

/** Données binaires (images importées, captures des retours). */
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

/* ---------- Catalogue (spec §7) ---------- */

export const platforms = pgTable('platforms', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  abbreviation: text('abbreviation'),
  /** pc | playstation | xbox | nintendo | sega | mobile | retro, `null` hors liste blanche. */
  family: text('family'),
  isOfficial: boolean('is_official').notNull().default(false),
});

export const genres = pgTable('genres', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
});

export const themes = pgTable('themes', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
});

export const games = pgTable(
  'games',
  {
    /** id IGDB */
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    summary: text('summary'),
    firstReleaseDate: date('first_release_date', { mode: 'date' }),
    releaseDecade: smallint('release_decade'),
    coverImageId: text('cover_image_id'),
    gameType: smallint('game_type'),
    /** Jeu principal d'un DLC ou d'une extension (id IGDB, pas de clé étrangère : il peut manquer). */
    parentGameId: integer('parent_game_id'),
    /** Version d'un autre jeu (édition GOTY, version régionale…), `version_parent` IGDB. */
    versionParentId: integer('version_parent_id'),
    /** Joueurs qui suivent un jeu avant sa sortie (IGDB `hypes`). */
    hypes: integer('hypes').notNull().default(0),
    /**
     * Popularité IGDB (`popularity_primitives`, part relative du total, rafraîchie chaque
     * semaine) : vues de la page, « veulent y jouer », « y jouent », « y ont joué ».
     */
    popVisits: real('pop_visits'),
    popWantToPlay: real('pop_want_to_play'),
    popPlaying: real('pop_playing'),
    popPlayed: real('pop_played'),
    popularityAt: timestamptz('popularity_at'),
    /**
     * Calculés à chaque série (spec §3.3 bis, §26.4) : jeu « connu » (pack de base), popularité en
     * rang (0 à 100), original de la famille d'éditions (`null` pour la carte elle-même) et type
     * d'édition. `merge_override` : décision manuelle de garder ce jeu en carte à part.
     */
    isKnown: boolean('is_known').notNull().default(false),
    popularityRank: real('popularity_rank'),
    editionParentId: integer('edition_parent_id'),
    editionKind: text('edition_kind'),
    mergeOverride: boolean('merge_override').notNull().default(false),
    totalRating: real('total_rating'),
    totalRatingCount: integer('total_rating_count').notNull().default(0),
    timeToBeatSec: integer('time_to_beat_sec'),
    developerName: text('developer_name'),
    /** Données brutes gardées pour reclasser un jeu sans rappeler IGDB. */
    keywords: text('keywords')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    contentDescriptors: text('content_descriptors')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    esrbAdultsOnly: boolean('esrb_adults_only').notNull().default(false),
    /** Cote : score recalculé chaque semaine, sans effet sur la rareté. */
    prestigeScore: real('prestige_score'),
    status: text('status').notNull().default('eligible'),
    statusReason: text('status_reason'),
    isDrawable: boolean('is_drawable').notNull().default(true),
    igdbUpdatedAt: timestamptz('igdb_updated_at'),
    syncedAt: timestamptz('synced_at').notNull().defaultNow(),
  },
  (t) => [
    check('games_status_check', sql`${t.status} in ('eligible', 'quarantine', 'excluded')`),
    index('games_status_idx').on(t.status),
    index('games_edition_parent_idx').on(t.editionParentId),
    check(
      'games_edition_kind_check',
      sql`${t.editionKind} is null or ${t.editionKind} in ('original', 'remake', 'remaster', 'port', 'version')`,
    ),
    index('games_igdb_updated_at_idx').on(t.igdbUpdatedAt),
    index('games_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
  ],
);

export const gamePlatforms = pgTable(
  'game_platforms',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    platformId: integer('platform_id')
      .notNull()
      .references(() => platforms.id),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.platformId] })],
);

export const gameGenres = pgTable(
  'game_genres',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    genreId: integer('genre_id')
      .notNull()
      .references(() => genres.id),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.genreId] })],
);

export const gameThemes = pgTable(
  'game_themes',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    themeId: integer('theme_id')
      .notNull()
      .references(() => themes.id),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.themeId] })],
);

/** Sociétés IGDB (développeurs et éditeurs). */
export const companies = pgTable('companies', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
});

export const gameCompanies = pgTable(
  'game_companies',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id),
    /** developer | publisher */
    role: text('role').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.companyId, t.role] }),
    check('game_companies_role_check', sql`${t.role} in ('developer', 'publisher')`),
    index('game_companies_company_idx').on(t.companyId),
  ],
);

/** Franchises IGDB (Zelda, Final Fantasy…). */
export const franchises = pgTable('franchises', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
});

export const gameFranchises = pgTable(
  'game_franchises',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    franchiseId: integer('franchise_id')
      .notNull()
      .references(() => franchises.id),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.franchiseId] }),
    index('game_franchises_franchise_idx').on(t.franchiseId),
  ],
);

/** Collections IGDB (séries de jeux : « Mario Kart », « Final Fantasy »…), critère « jeu connu ». */
export const collections = pgTable('collections', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
});

export const gameCollections = pgTable(
  'game_collections',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    collectionId: integer('collection_id')
      .notNull()
      .references(() => collections.id),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.collectionId] }),
    index('game_collections_collection_idx').on(t.collectionId),
  ],
);

/**
 * Versions d'un jeu d'origine (spec §3.3 bis) : remakes, remasters et portages listés par IGDB
 * sur le jeu d'origine. Sans clé étrangère : la version peut arriver avant l'original, ou être
 * exclue. Remplacé à chaque import de l'original. Sert à fusionner les éditions (lot 1).
 */
export const gameVersions = pgTable(
  'game_versions',
  {
    parentId: integer('parent_id').notNull(),
    childId: integer('child_id').notNull(),
    /** remake | remaster | port */
    kind: text('kind').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.parentId, t.childId, t.kind] }),
    index('game_versions_child_idx').on(t.childId),
    check('game_versions_kind_check', sql`${t.kind} in ('remake', 'remaster', 'port')`),
  ],
);

/* ---------- Modération (spec §4.4) ---------- */

/** Liste noire versionnée : survit aux réimports. Pas de FK, un jeu peut être bloqué avant import. */
export const blockedGames = pgTable('blocked_games', {
  gameId: integer('game_id').primaryKey(),
  reason: text('reason').notNull(),
  createdBy: integer('created_by'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

/* ---------- Modération (spec §4.4, phase 6) ---------- */

/**
 * Décision manuelle sur un jeu, gardée aux réimports : `approved` lève la quarantaine
 * automatique, `quarantine` la force ; `cover_hidden` remplace la jaquette par un visuel neutre.
 * Une exclusion passe par `blocked_games`.
 */
export const gameModeration = pgTable(
  'game_moderation',
  {
    gameId: integer('game_id')
      .primaryKey()
      .references(() => games.id),
    decision: text('decision'),
    coverHidden: boolean('cover_hidden').notNull().default(false),
    reason: text('reason'),
    decidedBy: integer('decided_by'),
    decidedAt: timestamptz('decided_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'game_moderation_decision_check',
      sql`${t.decision} is null or ${t.decision} in ('approved', 'quarantine')`,
    ),
  ],
);

/** Signalement d'un jeu par un joueur : un par joueur et par jeu tant qu'il est ouvert. */
export const reports = pgTable(
  'reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id),
    /** sexual | cover | wrong_info | other */
    reason: text('reason').notNull(),
    comment: text('comment'),
    /** open | accepted | dismissed */
    status: text('status').notNull().default('open'),
    resolvedBy: integer('resolved_by'),
    resolvedAt: timestamptz('resolved_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reports_open_unique')
      .on(t.userId, t.gameId)
      .where(sql`${t.status} = 'open'`),
    index('reports_game_idx').on(t.gameId, t.status),
    check('reports_reason_check', sql`${t.reason} in ('sexual', 'cover', 'wrong_info', 'other')`),
    check('reports_status_check', sql`${t.status} in ('open', 'accepted', 'dismissed')`),
  ],
);

/** Revue initiale des cartes Boss et plus (spec §4.4) : une ligne par carte vue. */
export const cardReviews = pgTable(
  'card_reviews',
  {
    cardId: integer('card_id')
      .primaryKey()
      .references(() => cards.id),
    /** ok | problem */
    verdict: text('verdict').notNull(),
    reviewedBy: integer('reviewed_by'),
    reviewedAt: timestamptz('reviewed_at').notNull().defaultNow(),
  },
  (t) => [check('card_reviews_verdict_check', sql`${t.verdict} in ('ok', 'problem')`)],
);

/** Journal des actions de modération : qui, quoi, quand. */
export const moderationLog = pgTable(
  'moderation_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    adminId: integer('admin_id'),
    action: text('action').notNull(),
    gameId: integer('game_id'),
    details: jsonb('details'),
    /** Dashboard admin (partie B) : rôle de l'auteur, cible et adresse (empreinte). */
    actorRole: text('actor_role'),
    targetType: text('target_type'),
    targetId: text('target_id'),
    ipHash: text('ip_hash'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('moderation_log_created_idx').on(t.createdAt.desc()),
    index('moderation_log_admin_idx').on(t.adminId),
  ],
);

/* ---------- Bêta fermée (phase 7) ---------- */

/** Codes d'invitation : l'inscription en demande un tant que `REGISTRATION_MODE=invite`. */
export const inviteCodes = pgTable(
  'invite_codes',
  {
    code: text('code').primaryKey(),
    /** Nombre d'inscriptions possibles avec ce code. */
    maxUses: integer('max_uses').notNull().default(1),
    uses: integer('uses').notNull().default(0),
    expiresAt: timestamptz('expires_at'),
    /** Pour qui ou pour quoi (« Discord », « Julien »…). */
    note: text('note'),
    createdBy: integer('created_by'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [check('invite_codes_uses_check', sql`${t.uses} >= 0 and ${t.uses} <= ${t.maxUses}`)],
);

/** Retours des testeurs (« Donner mon avis »), lus dans le back-office. */
export const feedback = pgTable(
  'feedback',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** Compte en jeu ; `null` pour un post Discord d'un membre sans compte lié. */
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** bug | idea | balance | other */
    kind: text('kind').notNull(),
    message: text('message').notNull(),
    /** Page où le joueur était (chemin seulement). */
    page: text('page'),
    userAgent: text('user_agent'),
    /** new | in_progress | done | rejected | duplicate */
    status: text('status').notNull().default('new'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Retours D6 : bouton du jeu ou forum #bugs de Discord. */
    source: text('source').notNull().default('game'),
    title: text('title'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    discordUserId: text('discord_user_id'),
    discordUsername: text('discord_username'),
    /**
     * Fil du forum (#bugs, #suggestions) ou message de départ (#bêta-retours, #bêta-bugs) :
     * un retour par fil ou par message.
     */
    discordThreadId: text('discord_thread_id').unique(),
    /** Salon Discord d'origine (`bugs`, `suggestions`, `bêta-retours`, `bêta-bugs`). */
    discordChannel: text('discord_channel'),
    /** Doublon : le retour qui le remplace (« Fusionner avec… »). */
    mergedInto: bigint('merged_into', { mode: 'number' }),
  },
  (t) => [
    check('feedback_kind_check', sql`${t.kind} in ('bug', 'idea', 'balance', 'other')`),
    check(
      'feedback_status_check',
      sql`${t.status} in ('new', 'in_progress', 'done', 'rejected', 'duplicate')`,
    ),
    check('feedback_source_check', sql`${t.source} in ('game', 'discord')`),
    index('feedback_created_idx').on(t.createdAt.desc()),
    index('feedback_discord_user_idx').on(t.discordUserId, t.createdAt),
  ],
);

/** Captures d'un retour (Discord ou jeu), 5 Mo au plus chacune, servies au dashboard seulement. */
export const feedbackAttachments = pgTable(
  'feedback_attachments',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    feedbackId: bigint('feedback_id', { mode: 'number' })
      .notNull()
      .references(() => feedback.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    data: bytea('data').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('feedback_attachments_size_check', sql`${t.size} <= 5242880`),
    index('feedback_attachments_feedback_idx').on(t.feedbackId),
  ],
);

/* ---------- Séries et cartes (spec §7.1, raretés Pixpedia) ---------- */

export const series = pgTable('series', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  rarityParams: jsonb('rarity_params').$type<RarityParams>().notNull(),
  /** `null` = brouillon recalculable. Une fois publiée, raretés et stats sont figées. */
  releasedAt: timestamptz('released_at'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

const rarityCheck = (col: unknown) =>
  sql`${col} in ('starter', 'bonus', 'combo', 'boss', 'final', 'hof')`;

export const cards = pgTable(
  'cards',
  {
    id: serial('id').primaryKey(),
    seriesId: integer('series_id')
      .notNull()
      .references(() => series.id),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id),
    /** Numéro dans la série (#0001…), par id IGDB croissant. Figé une fois la série publiée. */
    number: integer('number').notNull().default(0),
    /** Figée à la création de la carte. */
    rarity: text('rarity').notNull(),
    scoreAtPrint: real('score_at_print').notNull(),
    /** Stats figées, percentiles 10–99. */
    atk: smallint('atk').notNull(),
    def: smallint('def').notNull(),
    hp: smallint('hp').notNull(),
    spd: smallint('spd').notNull(),
    family: text('family').notNull(),
    /** Réservé au futur système de combat, pas encore tranché. */
    combat: jsonb('combat').notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('cards_series_game_unique').on(t.seriesId, t.gameId),
    check('cards_rarity_check', rarityCheck(t.rarity)),
    check(
      'cards_family_check',
      sql`${t.family} in ('action', 'strategie', 'reflexion', 'tir', 'course', 'rpg')`,
    ),
    check(
      'cards_stats_check',
      sql`${t.atk} between 10 and 99 and ${t.def} between 10 and 99 and ${t.hp} between 10 and 99 and ${t.spd} between 10 and 99`,
    ),
    index('cards_game_idx').on(t.gameId),
  ],
);

export const rarityOverrides = pgTable(
  'rarity_overrides',
  {
    gameId: integer('game_id')
      .primaryKey()
      .references(() => games.id),
    minRarity: text('min_rarity').notNull(),
    reason: text('reason').notNull(),
  },
  (t) => [check('rarity_overrides_rarity_check', rarityCheck(t.minRarity))],
);

/* ---------- Sets : progression de collection (spec §5.7) ---------- */

/**
 * Sets d'une série : plateforme, décennie, année, genre, thème, développeur, éditeur, franchise.
 * Reconstruits avec la série, dans la même transaction que le pool de tirage.
 */
export const sets = pgTable(
  'sets',
  {
    id: serial('id').primaryKey(),
    seriesId: integer('series_id')
      .notNull()
      .references(() => series.id),
    type: text('type').notNull(),
    /** Identifiant stable dans le type : slug IGDB, décennie (« 1990 ») ou année. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    total: integer('total').notNull(),
  },
  (t) => [
    unique('sets_series_type_key_unique').on(t.seriesId, t.type, t.key),
    index('sets_type_idx').on(t.seriesId, t.type, t.total),
  ],
);

export const setCards = pgTable(
  'set_cards',
  {
    setId: integer('set_id')
      .notNull()
      .references(() => sets.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    /** Rareté de la carte, recopiée pour tirer les packs de set sans copier le pool. */
    rarity: text('rarity'),
    /** 1..n par set et rareté, sans trou ; `null` si la carte n'est pas tirable. */
    drawIdx: integer('draw_idx'),
  },
  (t) => [
    primaryKey({ columns: [t.setId, t.cardId] }),
    index('set_cards_card_idx').on(t.cardId),
    index('set_cards_draw_idx').on(t.setId, t.rarity, t.drawIdx),
  ],
);

/** Cartes tirables par set et rareté : le tirage des packs de set (spec §5.5, §8.3). */
export const setDrawCounts = pgTable(
  'set_draw_counts',
  {
    setId: integer('set_id')
      .notNull()
      .references(() => sets.id, { onDelete: 'cascade' }),
    rarity: text('rarity').notNull(),
    n: integer('n').notNull(),
  },
  (t) => [primaryKey({ columns: [t.setId, t.rarity] })],
);

/* ---------- Packs et tirage (spec §5.4, §8) ---------- */

export const packTypes = pgTable('pack_types', {
  id: serial('id').primaryKey(),
  /** standard, n64, rpg, 1990s… */
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  /**
   * `{}` : pack standard, tiré dans `draw_pool`. `{ set: { type, key } }` : pack de set, tiré
   * directement dans `set_cards` du set de la série en cours (pas de copie du pool).
   */
  filter: jsonb('filter').notNull().default({}),
  /** Coût en éclats, 0 = pack rechargeable gratuit. */
  cost: integer('cost').notNull().default(0),
  /** Probabilités par emplacement : modifiables sans toucher au code, publiées dans le jeu. */
  odds: jsonb('odds').$type<SlotOdds[]>().notNull(),
  /** Taux de finition par carte (holo, full art), publiés avec les taux de drop. */
  finishOdds: jsonb('finish_odds')
    .$type<FinishOdds>()
    .notNull()
    .default({ holo: 0.05, fullart: 0.01 }),
  /**
   * Cartes liées au compte (packs VIP, d'événement…). Règle JONUM, non négociable :
   * un pack payé en argent réel et aléatoire donne toujours des cartes liées.
   */
  bindsCards: boolean('binds_cards').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  /** Pack de set : type du set (rayon de la boutique) et nombre de cartes tirables. */
  category: text('category'),
  size: integer('size').notNull().default(0),
});

/**
 * Événements (lot 7, spec §18 et §18.10) : esport (pronostics, cartes d'équipe), thématique
 * (pack temporaire, missions) ou communautaire (objectif collectif). Préparés à l'avance dans
 * le planificateur, ouverts et fermés par le job `event-lifecycle`. Aussi le nom affiché sur
 * les Éditions Arène.
 */
export const events = pgTable(
  'events',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    /** Nom générique, sans marque de tournoi (ex. « Worlds 2026 »). */
    name: text('name').notNull(),
    type: text('type').notNull().default('thematic'),
    status: text('status').notNull().default('draft'),
    description: text('description').notNull().default(''),
    startsAt: timestamptz('starts_at').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    /** Distribution des récompenses (fin de la phase « résultats »). */
    rewardsAt: timestamptz('rewards_at'),
    /** Réglages de l'événement (shared `eventConfigSchema`). */
    config: jsonb('config').notNull().default({}),
    createdBy: integer('created_by'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('events_type_check', sql`${t.type} in ('esport', 'thematic', 'community')`),
    check(
      'events_status_check',
      sql`${t.status} in ('draft', 'ready', 'scheduled', 'active', 'results', 'ended')`,
    ),
  ],
);

/** Index dense par rareté : un tirage = une lecture par clé primaire (spec §8.1). Reconstruit après chaque sync. */
export const drawPool = pgTable(
  'draw_pool',
  {
    packTypeId: integer('pack_type_id')
      .notNull()
      .references(() => packTypes.id),
    rarity: text('rarity').notNull(),
    /** 1..n, sans trou */
    idx: integer('idx').notNull(),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
  },
  (t) => [
    primaryKey({ columns: [t.packTypeId, t.rarity, t.idx] }),
    // Sans cet index, recalculer une série vérifie la clé étrangère en parcourant tout le pool.
    index('draw_pool_card_idx').on(t.cardId),
  ],
);

export const drawPoolCounts = pgTable(
  'draw_pool_counts',
  {
    packTypeId: integer('pack_type_id')
      .notNull()
      .references(() => packTypes.id),
    rarity: text('rarity').notNull(),
    n: integer('n').notNull(),
  },
  (t) => [primaryKey({ columns: [t.packTypeId, t.rarity] })],
);

/* ---------- Joueurs (spec §7, §7.1) ---------- */

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    username: text('username').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    /** player | admin */
    role: text('role').notNull().default('player'),
    /** Pays déclaré à l'inscription (spec §17.9). */
    countryCode: char('country_code', { length: 2 }).notNull(),
    /** Case « 15 ans ou plus » cochée à l'inscription. */
    ageConfirmedAt: timestamptz('age_confirmed_at').notNull(),
    /** CGU acceptées à l'inscription (bêta fermée et après). Vide pour les comptes d'avant. */
    termsAcceptedAt: timestamptz('terms_accepted_at'),
    /** Code d'invitation utilisé à l'inscription (bêta fermée). */
    inviteCode: text('invite_code'),
    /** Vérification d'email prévue, pas encore active (`null` = non vérifié). */
    emailVerifiedAt: timestamptz('email_verified_at'),
    /** Compte sanctionné par la modération : retiré des classements (§26.3 bis). */
    sanctionedAt: timestamptz('sanctioned_at'),
    /** Bannissement (sanction grave, §25.3.1 : tout le groupe de comptes liés) : connexion refusée. */
    bannedAt: timestamptz('banned_at'),
    banReason: text('ban_reason'),
    /** Bêta séparée (13/12) : seuls les testeurs (et les admins) se connectent sur beta.pixpedia.fr. */
    betaTester: boolean('beta_tester').notNull().default(false),
    packsAvailable: smallint('packs_available').notNull().default(10),
    packsUpdatedAt: timestamptz('packs_updated_at').notNull().defaultNow(),
    pityCounter: smallint('pity_counter').notNull().default(0),
    /** Monnaie gagnée en jouant. */
    shards: integer('shards').notNull().default(0),
    /** Monnaie payante : prévue dès le départ, aucun paiement actif. */
    coins: integer('coins').notNull().default(0),
    /**
     * Éclats liés : issus du recyclage de cartes liées. Jamais utilisables pour un pack (sinon une
     * carte payée redeviendrait des cartes libres revendables, règle JONUM) ; cosmétique seulement.
     */
    boundShards: integer('bound_shards').notNull().default(0),
    /** Réglage : recycler automatiquement les doublons Starter à leur révélation. */
    autoRecycleStarter: boolean('auto_recycle_starter').notNull().default(false),
    /** Packs de combat gagnés (tutoriel, victoires) et pas encore ouverts (§23.0 ter, §23.4). */
    combatPacks: integer('combat_packs').notNull().default(0),
    /** Packs de clan gagnés dans le coffre (§25.6), cartes toujours liées. */
    clanPacks: integer('clan_packs').notNull().default(0),
    /** Parrainage (lot 8, §22) : code personnel, packs gagnés comme parrain (libres) et pack de bienvenue du filleul (cartes liées 30 jours). */
    referralCode: text('referral_code').unique(),
    referralPacks: integer('referral_packs').notNull().default(0),
    welcomePacks: integer('welcome_packs').notNull().default(0),
    /** Empreinte de l'adresse IP d'inscription (hachée avec un sel, jamais l'adresse) : revue des parrainages. */
    signupIpHash: text('signup_ip_hash'),
    /** Dernière requête connectée (au plus une écriture par heure) : chef de clan inactif. */
    lastActiveAt: timestamptz('last_active_at'),
    /** Tutoriel du duel : fin (récompensée une seule fois) et étape où le reprendre. */
    tutorialDuelDoneAt: timestamptz('tutorial_duel_done_at'),
    tutorialDuelStep: integer('tutorial_duel_step').notNull().default(0),
    /** Option « Animations réduites » du profil (en plus de prefers-reduced-motion). */
    reducedMotion: boolean('reduced_motion').notNull().default(false),
    /**
     * Préférences partagées entre les appareils : derniers tri, filtres et recherche de chaque
     * liste (Codex, sets, détail d'un set, catalogue) et menu replié.
     */
    preferences: jsonb('preferences')
      .$type<Preferences>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /**
     * Franchise favorite (set de début, spec §26.10) : choisie à l'inscription, libre la 1re
     * semaine, puis une fois par saison (retours du 31/10). Ses cartes tombent deux fois plus.
     */
    favoriteFranchiseId: integer('favorite_franchise_id'),
    /** Saison (ou trimestre hors saison) du dernier changement après la 1re semaine. */
    favoriteChangedKey: text('favorite_changed_key'),
    /** Premier Hall of Fame vu : le saut de son animation est bloqué 1,5 s la première fois. */
    firstHofSeenAt: timestamptz('first_hof_seen_at'),
    /** XP de compte (retours D3) : missions et quêtes ; le niveau se calcule (`accountLevel`). */
    accountXp: integer('account_xp').notNull().default(0),
    /**
     * Octets (chantier B) : monnaie payante, objets fixes seulement, jamais convertie ni
     * transférée. Peut devenir négative après un remboursement ou une contestation (achats
     * bloqués jusqu'à régularisation).
     */
    octets: integer('octets').notNull().default(0),
    /** Mois de naissance (1er du mois), demandé une fois avant le premier achat. */
    birthMonth: date('birth_month', { mode: 'string' }),
    /** Moins de 18 ans : « j'ai l'accord de mes parents », coché avant le premier achat. */
    parentalConsentAt: timestamptz('parental_consent_at'),
    /** Achats et dépenses d'Octets bloqués (solde négatif, contestation, décision du staff). */
    paymentsBlockedAt: timestamptz('payments_blocked_at'),
    paymentsBlockedReason: text('payments_blocked_reason'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_username_lower_idx').on(sql`lower(${t.username})`),
    uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`),
    check('users_role_check', sql`${t.role} in ('player', 'readonly', 'moderator', 'admin')`),
    check(
      'users_currencies_check',
      sql`${t.shards} >= 0 and ${t.coins} >= 0 and ${t.boundShards} >= 0`,
    ),
  ],
);

/** Sessions : seul le hash SHA-256 du jeton est stocké, le jeton vit dans un cookie httpOnly. */
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const userCards = pgTable(
  'user_cards',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    /** normal | holo | fullart | arena (apparence seulement). */
    finish: text('finish').notNull().default('normal'),
    /** true = liée au compte : ni vendable ni échangeable ; recyclée, elle donne des éclats liés (spec §17.4). */
    isBound: boolean('is_bound').notNull().default(false),
    /** Événement d'une Édition Arène (obligatoire pour arena, vide sinon). */
    eventId: integer('event_id').references(() => events.id),
    /**
     * Édition Saison (spec §26.3) : carte tirée dans un pack de saison, liée, avec le sceau de
     * sa saison. Comptée à part de la même carte en version classique, et par saison.
     */
    seasonId: integer('season_id'),
    quantity: integer('quantity').notNull().default(1),
    /** Doublons marqués « disponibles à l'échange » (cartes libres seulement) : jamais recyclés. */
    forTrade: integer('for_trade').notNull().default(0),
    /** Exemplaires engagés dans une annonce ou un échange (à venir) : ni recyclés ni démarqués. */
    lockedQuantity: integer('locked_quantity').notNull().default(0),
    isFavorite: boolean('is_favorite').notNull().default(false),
    /**
     * Fabriquée à la forge (spec §26.7) : liée, jamais recyclée, échangée ni vendue (sinon
     * fabriquer puis recycler transformerait des éclats en autre chose). Ligne à part.
     */
    forged: boolean('forged').notNull().default(false),
    /** Édition Combat : sortie d'un pack de combat (mêmes stats, autre cadre). */
    combat: boolean('combat').notNull().default(false),
    /** Variante VIP (12/12) : pack abonné Pixpedia+, cadre or ; toujours liée, mêmes stats. */
    vip: boolean('vip').notNull().default(false),
    /** Date d'obtention du premier exemplaire (« Tirée le … », date de l'Édition Arène). */
    firstObtainedAt: timestamptz('first_obtained_at').notNull().defaultNow(),
  },
  (t) => [
    // Les doublons se comptent par carte, finition, liaison, événement, forge, saison, combat et VIP.
    uniqueIndex('user_cards_copy_unique').on(
      t.userId,
      t.cardId,
      t.finish,
      t.isBound,
      sql`coalesce(${t.eventId}, 0)`,
      t.forged,
      sql`coalesce(${t.seasonId}, 0)`,
      t.combat,
      t.vip,
    ),
    // Variante VIP payée (abonnement) : toujours liée (règle JONUM).
    check('user_cards_vip_check', sql`not ${t.vip} or ${t.isBound}`),
    // Une Édition Saison est toujours liée au compte (classement, spec §26.11 n° 1).
    check('user_cards_season_check', sql`${t.seasonId} is null or ${t.isBound}`),
    check('user_cards_quantity_check', sql`${t.quantity} > 0`),
    // Le dernier exemplaire n'est jamais échangé, vendu ni recyclé.
    check(
      'user_cards_reserved_check',
      sql`${t.forTrade} >= 0 and ${t.lockedQuantity} >= 0 and ${t.forTrade} + ${t.lockedQuantity} < ${t.quantity}`,
    ),
    check(
      'user_cards_trade_check',
      sql`(${t.forTrade} = 0 and ${t.lockedQuantity} = 0) or (not ${t.isBound} and ${t.finish} <> 'arena')`,
    ),
    check('user_cards_finish_check', sql`${t.finish} in ('normal', 'holo', 'fullart', 'arena')`),
    check(
      'user_cards_forged_check',
      sql`not ${t.forged} or (${t.isBound} and ${t.finish} = 'normal')`,
    ),
    // Une Édition Arène est toujours liée au compte et rattachée à son événement.
    check(
      'user_cards_arena_check',
      sql`${t.finish} <> 'arena' or (${t.isBound} and ${t.eventId} is not null)`,
    ),
    index('user_cards_user_idx').on(t.userId, t.firstObtainedAt.desc()),
  ],
);

/**
 * Éditions des exemplaires (spec §3.3 bis) : combien des `quantity` d'une ligne `user_cards`
 * sont un remake, un remaster ou un portage tiré ; le reste est l'original. Les doublons se
 * comptent par carte, toutes éditions confondues (la ligne `user_cards`). Quand `quantity`
 * baisse (recyclage, échange), un déclencheur retire d'abord les originaux, puis l'édition la
 * plus nombreuse (migration 0026).
 */
export const userCardEditions = pgTable(
  'user_card_editions',
  {
    userCardId: bigint('user_card_id', { mode: 'number' })
      .notNull()
      .references(() => userCards.id, { onDelete: 'cascade' }),
    /** Jeu de l'édition (remake, remaster, portage). */
    gameId: integer('game_id').notNull(),
    quantity: integer('quantity').notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.userCardId, t.gameId] }),
    check('user_card_editions_quantity_check', sql`${t.quantity} > 0`),
  ],
);

/**
 * Éditions débloquées par un joueur pour une carte (déjà tirées au moins une fois). Gardées même
 * si l'exemplaire est recyclé : elles restent au choix dans « Afficher comme ».
 */
export const userEditionUnlocks = pgTable(
  'user_edition_unlocks',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id').notNull(),
    /** Jeu de l'édition (remake, remaster, portage, édition Deluxe…). */
    gameId: integer('game_id').notNull(),
    unlockedAt: timestamptz('unlocked_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cardId, t.gameId] })],
);

/**
 * Édition affichée en mode compact du classeur, par jeu (choisie avec les flèches de la
 * vignette). Pas de ligne = la meilleure édition possédée. Suivie sur tous les appareils.
 */
export const userCardDisplay = pgTable(
  'user_card_display',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    gameId: integer('game_id').notNull(),
    preferredCopyId: bigint('preferred_copy_id', { mode: 'number' })
      .notNull()
      .references(() => userCards.id, { onDelete: 'cascade' }),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.gameId] })],
);

/**
 * Édition affichée par un joueur pour une carte (« Afficher comme ») : nom et jaquette de
 * l'édition partout chez lui. Apparence seulement : rareté, stats et sets restent ceux de la carte.
 * Pas de ligne = la carte d'origine.
 */
export const userCardLooks = pgTable(
  'user_card_looks',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id').notNull(),
    gameId: integer('game_id').notNull(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cardId] })],
);

/** Journal de chaque tirage, pour l'idempotence et les litiges (spec §5.4, §8.3). */
export const packOpenings = pgTable(
  'pack_openings',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    packTypeId: integer('pack_type_id')
      .notNull()
      .references(() => packTypes.id),
    idempotencyKey: uuid('idempotency_key').notNull(),
    /** [{cardId, gameId, rarity, finish, isNew}], dans l'ordre de révélation (la plus rare en dernier). */
    cards: jsonb('cards').notNull(),
    /**
     * Cartes déjà révélées au joueur (règle anti-fuite) : l'API ne renvoie la rareté et la
     * finition d'une carte qu'à sa révélation, dans l'ordre.
     */
    revealedCount: smallint('revealed_count').notNull().default(0),
    openedAt: timestamptz('opened_at').notNull().defaultNow(),
  },
  (t) => [unique('pack_openings_idempotency_unique').on(t.userId, t.idempotencyKey)],
);

/**
 * Journal des tirages (audit A3, indispensable avant toute vente) : une ligne par ouverture,
 * écrite dans la transaction du tirage. Taux réellement appliqués (après garantie et repli),
 * version des taux (empreinte), taille du pool par rareté, résultat dans l'ordre des
 * emplacements, compteur de garantie avant et après, et nombre attendu de cartes par rareté
 * (shared `drop-model`) : le dashboard compare l'observé à l'attendu sans rien recalculer.
 */
export const packDrawLog = pgTable(
  'pack_draw_log',
  {
    openingId: bigint('opening_id', { mode: 'number' })
      .primaryKey()
      .references(() => packOpenings.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    packTypeId: integer('pack_type_id')
      .notNull()
      .references(() => packTypes.id),
    /** classique, boutique, saison, combat, collection, clan, parrainage, événement. */
    category: text('category').notNull(),
    /** Taux appliqués à chaque emplacement, en %, après garantie et repli. */
    odds: jsonb('odds').$type<SlotOdds[]>().notNull(),
    /** Empreinte (sha-256, 16 caractères) des taux publiés du type de pack. */
    oddsVersion: text('odds_version').notNull(),
    /** Cartes disponibles par rareté au moment du tirage (`null` : pool non compté). */
    pool: jsonb('pool').$type<Record<string, number> | null>(),
    /** Raretés tirées, dans l'ordre des emplacements. */
    result: jsonb('result').$type<string[]>().notNull(),
    /** Nombre attendu de cartes par rareté pour ce pack (somme = taille du pack). */
    expected: jsonb('expected').$type<Record<string, number>>().notNull(),
    /** Garantie : compteur avant et après (Boss pour le classique, Hall of Fame pour la saison). */
    pityBefore: integer('pity_before'),
    pityAfter: integer('pity_after'),
    /** Règle qui change volontairement la rareté (premier pack, anti-doublon de saison…). */
    rule: text('rule'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('pack_draw_log_created_idx').on(t.createdAt),
    index('pack_draw_log_user_idx').on(t.userId, t.createdAt),
  ],
);

/**
 * Paiements Stripe (chantier B) : une ligne par session Checkout, créée avant la redirection.
 * Le crédit des Octets ne vient que du webhook signé (`stripe_events` le rend idempotent).
 */
export const payments = pgTable(
  'payments',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** Compte supprimé : la ligne reste (comptabilité, 10 ans), sans lien vers le joueur. */
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    bundleCode: text('bundle_code').notNull(),
    /** Prix TTC payé, en centimes d'euro. */
    cents: integer('cents').notNull(),
    octets: integer('octets').notNull(),
    /** pending | paid | failed | refunded | partially_refunded | disputed | refused_country | expired */
    status: text('status').notNull().default('pending'),
    stripeSessionId: text('stripe_session_id').unique(),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    stripeChargeId: text('stripe_charge_id'),
    refundedCents: integer('refunded_cents').notNull().default(0),
    /** Octets retirés (remboursement, contestation) et rendus (contestation gagnée). */
    revokedOctets: integer('revoked_octets').notNull().default(0),
    withdrawalWaiverAt: timestamptz('withdrawal_waiver_at').notNull(),
    parentalConsentAt: timestamptz('parental_consent_at'),
    minor: boolean('minor').notNull().default(false),
    receiptUrl: text('receipt_url'),
    invoiceId: text('invoice_id'),
    invoiceNumber: text('invoice_number'),
    invoiceUrl: text('invoice_url'),
    invoicePdf: text('invoice_pdf'),
    billingCountry: char('billing_country', { length: 2 }),
    cardCountry: char('card_country', { length: 2 }),
    paidAt: timestamptz('paid_at'),
    /** Facture d'un mois de Pixpedia+ (`bundle_code` = `pixpedia-plus`), sinon nul. */
    subscriptionId: integer('subscription_id').references((): AnyPgColumn => subscriptions.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('payments_user_idx').on(t.userId, t.createdAt),
    index('payments_paid_idx').on(t.paidAt),
    // Une facture Stripe ne crédite qu'une fois (abonnement : un paiement par facture).
    uniqueIndex('payments_invoice_unique')
      .on(t.invoiceId)
      .where(sql`${t.invoiceId} is not null`),
    check(
      'payments_status_check',
      sql`${t.status} in ('pending', 'paid', 'failed', 'refunded', 'partially_refunded', 'disputed', 'refused_country', 'expired')`,
    ),
  ],
);

/**
 * Abonnement Pixpedia+ (12/12, `FEATURE_SUBSCRIPTION`) : un abonnement Stripe par ligne. Les
 * avantages courent jusqu'à `paid_until` (fin de la période de la dernière facture payée), même
 * résilié. Chaque facture payée est aussi une ligne de `payments` (plafonds, reçus, remboursements).
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    /** Compte supprimé : la ligne reste (comptabilité), sans lien vers le joueur. */
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    stripeSubscriptionId: text('stripe_subscription_id').notNull().unique(),
    stripeCustomerId: text('stripe_customer_id'),
    /** Statut Stripe (`active`, `past_due`, `canceled`…), recopié par les webhooks. */
    status: text('status').notNull(),
    /** Résiliation demandée : s'arrête à la fin de la période payée. */
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    paidUntil: timestamptz('paid_until'),
    priceCents: integer('price_cents').notNull(),
    canceledAt: timestamptz('canceled_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('subscriptions_user_idx').on(t.userId, t.createdAt)],
);

/** Achats refusés avant paiement (plafond, âge, accord parental, pays, blocage) : statistiques. */
export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bundleCode: text('bundle_code'),
    reason: text('reason').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('payment_attempts_created_idx').on(t.createdAt)],
);

/**
 * Pub récompensée (chantier C1, `FEATURE_REWARDED_ADS`) : un jeton à usage unique par pub,
 * délivré avant l'affichage, consommé à la récompense (+1 pack classique). Haché en base.
 */
export const adRewards = pgTable(
  'ad_rewards',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    /** Récompense : `pack`, `mission_reroll` ou `login_double` (shared `AD_REWARD_KINDS`). */
    kind: text('kind').notNull().default('pack'),
    /** Jour de Paris (AAAA-MM-JJ) : plafond quotidien. */
    day: text('day').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    claimedAt: timestamptz('claimed_at'),
  },
  (t) => [
    index('ad_rewards_user_day_idx').on(t.userId, t.day),
    check('ad_rewards_kind_check', sql`${t.kind} in ('pack', 'mission_reroll', 'login_double')`),
  ],
);

/** Événements Stripe déjà traités : un même événement rejoué ne fait rien (idempotence). */
export const stripeEvents = pgTable('stripe_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: timestamptz('received_at').notNull().defaultNow(),
});

/**
 * Boutique d'Octets (chantier B) : objets fixes, jamais aléatoires. `kind` : `pix` (tenue de
 * Pix hors saison, `ref` = code de `pix_items`) ou `title` (titre de profil, `ref` = texte).
 */
export const shopOffers = pgTable(
  'shop_offers',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    kind: text('kind').notNull(),
    ref: text('ref').notNull(),
    name: text('name').notNull(),
    priceOctets: integer('price_octets').notNull(),
    active: boolean('active').notNull().default(true),
    /** Dates de vente (12/12) : en vente seulement entre les deux (nul = sans limite). */
    availableFrom: timestamptz('available_from'),
    availableUntil: timestamptz('available_until'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'shop_offers_kind_check',
      sql`${t.kind} in ('pix', 'title', 'avatar', 'frame', 'background', 'card_back')`,
    ),
    check('shop_offers_price_check', sql`${t.priceOctets} > 0`),
  ],
);

/** Tout mouvement de monnaie est tracé (spec §7.1). */
export const currencyLedger = pgTable(
  'currency_ledger',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** shards | bound_shards | coins | octets */
    currency: text('currency').notNull(),
    delta: integer('delta').notNull(),
    /** recycle | pack_purchase | reward… */
    reason: text('reason').notNull(),
    refId: bigint('ref_id', { mode: 'number' }),
    /** Référence externe (identifiant Stripe d'une session, d'un remboursement…). */
    externalRef: text('external_ref'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'currency_ledger_currency_check',
      sql`${t.currency} in ('shards', 'bound_shards', 'coins', 'octets')`,
    ),
    // Octets : achat, dépense, remboursement, contestation, correction du staff. Jamais de
    // conversion ni de transfert (shared `OCTETS_LEDGER_REASONS`).
    check(
      'currency_ledger_octets_reason_check',
      sql`${t.currency} <> 'octets' or ${t.reason} in ('purchase', 'spend', 'refund', 'dispute', 'dispute_won', 'admin', 'subscription')`,
    ),
    index('currency_ledger_user_idx').on(t.userId, t.createdAt),
  ],
);

/**
 * Recyclages déjà traités, par clé d'idempotence : un double clic ou un rejeu renvoie le même
 * résultat sans recycler deux fois.
 */
export const recycleRequests = pgTable(
  'recycle_requests',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    idempotencyKey: uuid('idempotency_key').notNull(),
    result: jsonb('result').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.idempotencyKey] })],
);

/**
 * Événements de drop annoncés à la communauté (« pseudo a tiré Jeu »).
 * Écrits dans la transaction d'ouverture ; le temps réel (SSE ou WebSocket) viendra plus tard.
 */
export const dropEvents = pgTable(
  'drop_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** card_drop_hof */
    kind: text('kind').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Annonce dans le salon #drops du Discord (job `discord-drops`), `null` tant qu'à faire. */
    announcedAt: timestamptz('announced_at'),
  },
  (t) => [
    check('drop_events_kind_check', sql`${t.kind} in ('card_drop_hof')`),
    index('drop_events_kind_created_idx').on(t.kind, t.createdAt),
  ],
);

/* ---------- Suivi des imports ---------- */

export const syncRuns = pgTable('sync_runs', {
  id: serial('id').primaryKey(),
  /** full | incremental | series */
  kind: text('kind').notNull(),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
  finishedAt: timestamptz('finished_at'),
  added: integer('added').notNull().default(0),
  updated: integer('updated').notNull().default(0),
  excluded: integer('excluded').notNull().default(0),
  quarantined: integer('quarantined').notNull().default(0),
  error: text('error'),
  report: jsonb('report'),
});

/* ---------- Pays et fonctions payantes (spec §17.9) ---------- */

/** Vide pour l'instant : aucun paiement n'est actif. 'ZZ' = réglage par défaut. */
export const countryFeatures = pgTable('country_features', {
  countryCode: char('country_code', { length: 2 }).primaryKey(),
  canSubscribe: boolean('can_subscribe').notNull().default(false),
  canBuyCoins: boolean('can_buy_coins').notNull().default(false),
  canUseMarket: boolean('can_use_market').notNull().default(true),
  canEarnCoins: boolean('can_earn_coins').notNull().default(true),
});

/* ---------- Socle des lots avant la bêta ---------- */

/**
 * Feature flags (un par lot) : activés ou coupés depuis le back-office, sans redéployer.
 * Un drapeau sans ligne vaut `false`. Liste et libellés : `FEATURE_FLAGS` (shared).
 */
export const featureFlags = pgTable('feature_flags', {
  key: text('key').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

/**
 * Réglages d'équilibrage (spec §26.12) : une ligne par clé, globale (`season_id` vide) ou propre
 * à une saison. Valeurs validées par `ECONOMY_SCHEMAS` (shared) ; défauts dans `ECONOMY_DEFAULTS`.
 * La clé étrangère vers `seasons` arrive avec la table des saisons (lot 3).
 */
export const economyConfig = pgTable(
  'economy_config',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id'),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('economy_config_scope_key_idx').on(sql`coalesce(${t.seasonId}, 0)`, t.key)],
);

/**
 * Exécutions des jobs planifiés (un seul planificateur pour la sync IGDB, les saisons et les
 * événements) : sert à savoir si un job est dû, et de journal dans le back-office.
 */
export const jobRuns = pgTable(
  'job_runs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    job: text('job').notNull(),
    /** Heure du jeu (accélérée en dev) à laquelle le job a été lancé. */
    scheduledFor: timestamptz('scheduled_for').notNull(),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
    /** running | ok | error | skipped */
    status: text('status').notNull().default('running'),
    dryRun: boolean('dry_run').notNull().default(false),
    details: jsonb('details'),
    error: text('error'),
  },
  (t) => [
    check('job_runs_status_check', sql`${t.status} in ('running', 'ok', 'error', 'skipped')`),
    index('job_runs_job_started_idx').on(t.job, t.startedAt.desc()),
    // Jamais deux exécutions réelles du même job en même temps.
    uniqueIndex('job_runs_one_running_idx')
      .on(t.job)
      .where(sql`${t.status} = 'running' and not ${t.dryRun}`),
  ],
);

/**
 * Conversation d'un retour Discord (31/10) : chaque réponse du fil (ou réponse au message de
 * départ dans un salon bêta) remonte dans le dashboard, dans l'ordre. Images : leurs noms.
 */
export const feedbackMessages = pgTable(
  'feedback_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    feedbackId: bigint('feedback_id', { mode: 'number' })
      .notNull()
      .references(() => feedback.id, { onDelete: 'cascade' }),
    discordMessageId: text('discord_message_id').notNull().unique(),
    discordUserId: text('discord_user_id').notNull(),
    discordUsername: text('discord_username').notNull(),
    body: text('body').notNull(),
    attachments: text('attachments')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('feedback_messages_feedback_idx').on(t.feedbackId, t.createdAt)],
);

/**
 * Mot de passe oublié (26/10) : lien envoyé par email, seul le SHA-256 du jeton est stocké,
 * valable 1 h, usage unique ; ne vaut plus si l'email du compte a changé depuis l'envoi.
 */
export const passwordResets = pgTable(
  'password_resets',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
  },
  (t) => [index('password_resets_user_idx').on(t.userId, t.createdAt.desc())],
);

/** Liens de vérification d'email : seul le SHA-256 du jeton est stocké, valable 48 h, usage unique. */
export const emailVerifications = pgTable(
  'email_verifications',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Adresse au moment de l'envoi : le lien ne vaut plus si l'email change. */
    email: text('email').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
  },
  (t) => [index('email_verifications_user_idx').on(t.userId, t.createdAt.desc())],
);

/* ---------- Économie (lot 2, spec §26.6 à §26.10) ---------- */

/** Éclats gagnés au recyclage par semaine (lundi 0 h, heure de Paris) : plafond `recycle.weeklyCap`. */
export const recycleWeekly = pgTable(
  'recycle_weekly',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    week: date('week', { mode: 'string' }).notNull(),
    earned: integer('earned').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.week] })],
);

/** Packs payés en éclats par semaine : limite `shop.weeklyLimit`. */
export const shopWeekly = pgTable(
  'shop_weekly',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    week: date('week', { mode: 'string' }).notNull(),
    packs: integer('packs').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.week] })],
);

/** Connexion quotidienne (jour de Paris) : éclats versés une fois par jour. */
export const dailyLogins = pgTable(
  'daily_logins',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    shards: integer('shards').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/**
 * Fabrications à la forge (spec §26.7) : historique et limites par saison (1 Hall of Fame,
 * 3 Boss finals). `season_key` : id de saison (lot 3), d'ici là le trimestre (« 2026-T4 »).
 */
export const forgeLog = pgTable(
  'forge_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    rarity: text('rarity').notNull(),
    seasonKey: text('season_key').notNull(),
    cost: integer('cost').notNull(),
    /** Un double clic ne fabrique jamais deux fois. */
    idempotencyKey: uuid('idempotency_key').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('forge_log_user_season_idx').on(t.userId, t.seasonKey),
    uniqueIndex('forge_log_idempotency_idx').on(t.userId, t.idempotencyKey),
  ],
);

/** Liste de souhaits (5 cartes au plus, `forge.wishlistSize`), jauge à l'accueil. */
export const wishlist = pgTable(
  'wishlist',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cardId] })],
);

/**
 * Missions tirées pour un joueur (spec §26.9) : 3 du jour (dont 1 remplaçable), 3 de la
 * semaine, et 1 « découverte » par jour pendant les 7 premiers jours (§26.10). Définitions
 * dans `MISSIONS` (shared). Récompense versée à la réussite, dans la même transaction.
 */
export const userMissions = pgTable(
  'user_missions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** day | week | discovery */
    period: text('period').notNull(),
    periodKey: date('period_key', { mode: 'string' }).notNull(),
    slot: smallint('slot').notNull(),
    code: text('code').notNull(),
    target: integer('target').notNull(),
    progress: integer('progress').notNull().default(0),
    rewardShards: integer('reward_shards').notNull(),
    rerolled: boolean('rerolled').notNull().default(false),
    completedAt: timestamptz('completed_at'),
  },
  (t) => [
    uniqueIndex('user_missions_slot_idx').on(t.userId, t.period, t.periodKey, t.slot),
    check('user_missions_period_check', sql`${t.period} in ('day', 'week', 'discovery')`),
  ],
);

/**
 * Quêtes réclamées (retours D3, D4) : quêtes de compte (`season_id` 0) et de saison. La
 * progression se calcule depuis les données du jeu ; cette ligne garantit une seule récompense.
 */
export const userQuests = pgTable(
  'user_quests',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 0 : quête de compte ; sinon l'id de la saison (sans clé étrangère, 0 n'existe pas). */
    seasonId: integer('season_id').notNull().default(0),
    code: text('code').notNull(),
    accountXp: integer('account_xp').notNull().default(0),
    passXp: integer('pass_xp').notNull().default(0),
    tokens: integer('tokens').notNull().default(0),
    claimedAt: timestamptz('claimed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.seasonId, t.code] })],
);

/**
 * Récompenses en attente de leur fonction (ex. cadeau de la 1re semaine : 2 packs de saison,
 * versés quand les saisons existent, lot 3). `granted_at` une fois versée.
 */
export const userRewards = pgTable(
  'user_rewards',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** season_packs | shards… */
    kind: text('kind').notNull(),
    amount: integer('amount').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    grantedAt: timestamptz('granted_at'),
  },
  (t) => [uniqueIndex('user_rewards_reason_idx').on(t.userId, t.reason)],
);

/* ---------- Saisons (lot 3, spec §26.3 à §26.13) ---------- */

/**
 * Saisons : 13 semaines (12 de jeu, 1 de transition) ; la S0 de la bêta en dure 5. Statut
 * brouillon → prête → programmée → en cours → transition → terminée (planificateur, lot 3c).
 * Réglages propres à la saison : `economy_config.season_id`.
 */
export const seasons = pgTable(
  'seasons',
  {
    id: serial('id').primaryKey(),
    /** « S0 », « S1 »… : sceau des Éditions Saison. */
    code: text('code').notNull().unique(),
    number: integer('number').notNull(),
    name: text('name').notNull(),
    /** Thème d'interface et visuels (pack, édition, carte de saison) : « press-start ». */
    themeSlug: text('theme_slug').notNull(),
    /** Critères du set (générateur) et réglages du thème. */
    themeRules: jsonb('theme_rules').notNull().default({}),
    startsAt: timestamptz('starts_at').notNull(),
    /**
     * Fin des packs de saison ; ensuite, la semaine de transition. `null` : saison sans date de
     * fin (la S0, décision du 15/10), fixée plus tard par `pnpm worker:season end`.
     */
    playEndsAt: timestamptz('play_ends_at'),
    endsAt: timestamptz('ends_at'),
    status: text('status').notNull().default('draft'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Planificateur (§26.3 quinquies) : textes, carte de saison, simulation, validation. */
    description: text('description').notNull().default(''),
    teaser: text('teaser').notNull().default(''),
    /** Carte de saison : deux lignes de titre, ligne du terminal, accent (`CardDesign`). */
    cardDesign: jsonb('card_design'),
    /** Dernière simulation (`SimulationResult`) et dernier changement des réglages ou du set. */
    simulation: jsonb('simulation'),
    economyChangedAt: timestamptz('economy_changed_at'),
    previewValidatedAt: timestamptz('preview_validated_at'),
    /** Admin qui a validé l'aperçu (sans clé étrangère : vider les comptes ne touche pas aux saisons). */
    previewValidatedBy: integer('preview_validated_by'),
    /** S1 : ne démarre pas tant que la remise à zéro de la bêta n'est pas faite (§26.3 quater). */
    requiresBetaReset: boolean('requires_beta_reset').notNull().default(false),
    betaResetAt: timestamptz('beta_reset_at'),
    /** Jours ajoutés par la prolongation automatique (saison suivante pas prête à J0). */
    extendedDays: integer('extended_days').notNull().default(0),
    /**
     * Bêta séparée (13/12, docs/plan-beta-separee.md). Côté jeu : « Ouvrir en bêta » (dashboard),
     * la saison devient jouable sur la bêta tout de suite. Côté bêta seulement : `beta_of_id` = la
     * saison du jeu dont celle-ci est la copie de test (progression à part, gardée à chaque synchro).
     */
    betaOpenedAt: timestamptz('beta_opened_at'),
    betaOfId: integer('beta_of_id'),
  },
  (t) => [
    check(
      'seasons_status_check',
      sql`${t.status} in ('draft', 'ready', 'scheduled', 'active', 'transition', 'ended')`,
    ),
    check(
      'seasons_dates_check',
      sql`(${t.playEndsAt} is null and ${t.endsAt} is null) or (${t.startsAt} < ${t.playEndsAt} and ${t.playEndsAt} <= ${t.endsAt})`,
    ),
  ],
);

/** Set de saison (328 cartes) : rareté propre au set (§26.3, décision du 15/10/2026). */
export const seasonCards = pgTable(
  'season_cards',
  {
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    /** Numéro dans le set (1..328). */
    number: integer('number').notNull(),
    rarity: text('rarity').notNull(),
    /** Index de tirage 1..n par rareté. */
    drawIdx: integer('draw_idx').notNull(),
    /** Camp de la carte (saison à factions), `multi` pour le multiplateforme. */
    faction: text('faction'),
  },
  (t) => [
    primaryKey({ columns: [t.seasonId, t.cardId] }),
    uniqueIndex('season_cards_draw_idx').on(t.seasonId, t.rarity, t.drawIdx),
    check('season_cards_rarity_check', rarityCheck(t.rarity)),
  ],
);

/**
 * Progression d'un joueur dans une saison : passe (XP, palier), jetons, Pixels, garantie Hall of
 * Fame, packs de saison bonus (qui ne disparaissent pas à minuit) et fin du set.
 */
/**
 * Bêta séparée (13/12) : saison choisie par un testeur sur la bêta (une copie de test). Pas de
 * ligne = la saison en cours du jeu. Table propre à la bêta (gardée à chaque synchro).
 */
export const betaSeasonChoices = pgTable('beta_season_choices', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  seasonId: integer('season_id')
    .notNull()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  chosenAt: timestamptz('chosen_at').notNull().defaultNow(),
});

export const userSeasons = pgTable(
  'user_seasons',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    xp: integer('xp').notNull().default(0),
    tier: integer('tier').notNull().default(0),
    tokens: integer('tokens').notNull().default(0),
    pixels: integer('pixels').notNull().default(0),
    bonusPacks: integer('bonus_packs').notNull().default(0),
    /** Packs bonus déjà versés après le dernier palier (1 tous les 300 XP, 10 au plus). */
    overflowPacks: integer('overflow_packs').notNull().default(0),
    packsSinceHof: integer('packs_since_hof').notNull().default(0),
    packsOpened: integer('packs_opened').notNull().default(0),
    /** Heure exacte de la dernière carte du set (classement, §26.3 bis). */
    completedAt: timestamptz('completed_at'),
    joinedAt: timestamptz('joined_at').notNull().defaultNow(),
    /** Packs collection gagnés et pas encore ouverts (paliers du set, classement). */
    collectionPacks: integer('collection_packs').notNull().default(0),
    /** Numéro de participant (ordre d'arrivée au seuil de participation) : carte de saison. */
    participantNumber: integer('participant_number'),
    participatedAt: timestamptz('participated_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seasonId] }),
    check(
      'user_seasons_values_check',
      sql`${t.xp} >= 0 and ${t.tokens} >= 0 and ${t.pixels} >= 0 and ${t.bonusPacks} >= 0`,
    ),
  ],
);

/** Packs de saison ouverts par jour de Paris : le stock du jour se calcule à la demande. */
export const seasonPacksDaily = pgTable(
  'season_packs_daily',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    opened: integer('opened').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.seasonId, t.day] })],
);

/** Packs de base achetés en Pixels par semaine (3 au plus, §26.8). */
export const pixelWeekly = pgTable(
  'pixel_weekly',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    week: date('week', { mode: 'string' }).notNull(),
    packs: integer('packs').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.week] })],
);

/** Cosmétiques gagnés (passe, paliers du set, événements) : jamais achetés (§17.1). */
export const userCosmetics = pgTable(
  'user_cosmetics',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** « s0:avatar:4 », « s0:card-back »… */
    cosmeticRef: text('cosmetic_ref').notNull(),
    kind: text('kind').notNull(),
    seasonId: integer('season_id').references(() => seasons.id),
    obtainedAt: timestamptz('obtained_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cosmeticRef] })],
);

/** Paliers du set de saison déjà versés (Bronze, Argent, Or, Or rapide) : une fois chacun. */
export const seasonTierClaims = pgTable(
  'season_tier_claims',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    tier: text('tier').notNull(),
    claimedAt: timestamptz('claimed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.seasonId, t.tier] })],
);

/**
 * Récompenses de classement d'une saison (§26.3 bis) : calculées à la fin des packs de saison,
 * vérifiées à la main (top 100), puis versées (`granted_at`).
 */
export const seasonAwards = pgTable(
  'season_awards',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    kind: text('kind').notNull(),
    title: text('title'),
    topPercent: real('top_percent'),
    holoNumber: integer('holo_number'),
    collectionPacks: integer('collection_packs').notNull().default(0),
    cosmetics: jsonb('cosmetics').$type<string[]>().notNull().default([]),
    computedAt: timestamptz('computed_at').notNull().defaultNow(),
    grantedAt: timestamptz('granted_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seasonId] }),
    check('season_awards_kind_check', sql`${t.kind} in ('top', 'percent', 'finisher')`),
  ],
);

/** Thèmes d'interface (§26.3 ter) : un par saison, gardé pour toujours par les participants. */
export const uiThemes = pgTable('ui_themes', {
  slug: text('slug').primaryKey(),
  /** Saison qui l'a introduit (un brouillon supprimé laisse le thème, sans saison). */
  seasonId: integer('season_id').references(() => seasons.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  previewUrl: text('preview_url'),
  /** Jetons de couleur envoyés depuis le planificateur (`ThemeVars`) ; vide : fichier CSS livré. */
  vars: jsonb('vars').notNull().default({}),
});

export const userUiThemes = pgTable(
  'user_ui_themes',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    themeSlug: text('theme_slug')
      .notNull()
      .references(() => uiThemes.slug, { onDelete: 'cascade' }),
    unlockedAt: timestamptz('unlocked_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.themeSlug] })],
);

/** Validation d'une saison par les admins (2 distincts pour passer « prête »). */
export const seasonApprovals = pgTable(
  'season_approvals',
  {
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    adminId: integer('admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    approvedAt: timestamptz('approved_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.adminId] })],
);

/** Annonces programmées d'une saison : teaser, lancement, rappel de fin, récap. */
export const seasonAnnouncements = pgTable(
  'season_announcements',
  {
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    scheduledAt: timestamptz('scheduled_at').notNull(),
    sentAt: timestamptz('sent_at'),
  },
  (t) => [
    primaryKey({ columns: [t.seasonId, t.kind] }),
    check(
      'season_announcements_kind_check',
      sql`${t.kind} in ('teaser', 'launch', 'end_reminder', 'recap')`,
    ),
  ],
);

/** Factions d'une saison (CONSOLE WARS) : générique, réutilisable. */
export const seasonFactions = pgTable(
  'season_factions',
  {
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    color: text('color').notNull(),
    emblem: text('emblem').notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.slug] })],
);

/** « Fronts » de la semaine : une faction en avant (points ×N), semaine 1 = début de saison. */
export const seasonFronts = pgTable(
  'season_fronts',
  {
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    week: integer('week').notNull(),
    factionSlug: text('faction_slug').notNull(),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.week] })],
);

/** Camp choisi par un joueur, verrouillé jusqu'à la fin de la saison. */
export const userFactions = pgTable(
  'user_factions',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    factionSlug: text('faction_slug').notNull(),
    chosenAt: timestamptz('chosen_at').notNull().defaultNow(),
    /** Changement de camp de la saison (une fois, `factions.switch`), `null` = jamais changé. */
    switchedAt: timestamptz('switched_at'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.seasonId] })],
);

/** Points de faction, un par action (pack de saison, set fini…), pour le classement en moyenne. */
export const factionPoints = pgTable(
  'faction_points',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    factionSlug: text('faction_slug').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    points: integer('points').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('faction_points_season_idx').on(t.seasonId, t.factionSlug)],
);

/** Decks de duel d'un joueur (§23.0) : 15 cartes de sa collection classique, budget 40. */
export const decks = pgTable(
  'decks',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('decks_user_idx').on(t.userId)],
);

export const deckCards = pgTable(
  'deck_cards',
  {
    deckId: integer('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    count: smallint('count').notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.deckId, t.cardId] }),
    check('deck_cards_count_check', sql`${t.count} between 1 and 4`),
  ],
);

/**
 * Un duel (§23.0) : decks figés au départ, état du moteur, choix verrouillés du tour en cours
 * (jamais renvoyés à l'adversaire avant la révélation) et échéance du tour, côté serveur.
 */
export const duels = pgTable(
  'duels',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** `bot` (entraînement ou placement), `ranked` (classé), `tutorial`, `friendly` (défi). */
    mode: text('mode').notNull(),
    status: text('status').notNull().default('active'),
    p0: integer('p0')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Adversaire humain, ou `null` contre un bot. */
    p1: integer('p1').references(() => users.id, { onDelete: 'cascade' }),
    bot: text('bot'),
    decks: jsonb('decks').notNull(),
    state: jsonb('state').notNull(),
    pending: jsonb('pending').notNull().default({}),
    turnDeadline: timestamptz('turn_deadline'),
    /** Dernière présence de chaque joueur (déconnexion : défaite après 30 s). */
    seen: jsonb('seen').notNull().default({}),
    winner: smallint('winner'),
    reason: text('reason'),
    /** Saison du jeu (classement aligné sur les saisons, §23.3). */
    seasonId: integer('season_id').references(() => seasons.id, { onDelete: 'set null' }),
    ratingDelta: jsonb('rating_delta'),
    /** Pack de combat versé au vainqueur (plafond quotidien, §23.4). */
    rewarded: boolean('rewarded').notNull().default(false),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    endedAt: timestamptz('ended_at'),
  },
  (t) => [
    check('duels_mode_check', sql`${t.mode} in ('bot', 'ranked', 'tutorial', 'friendly')`),
    check('duels_status_check', sql`${t.status} in ('active', 'over')`),
    index('duels_p0_idx').on(t.p0, t.createdAt.desc()),
    index('duels_p1_idx').on(t.p1, t.createdAt.desc()),
  ],
);

/** Replay d'un duel : choix et événements de chaque tour (anti-triche, partage). */
export const duelTurns = pgTable(
  'duel_turns',
  {
    duelId: bigint('duel_id', { mode: 'number' })
      .notNull()
      .references(() => duels.id, { onDelete: 'cascade' }),
    turn: integer('turn').notNull(),
    choices: jsonb('choices').notNull(),
    events: jsonb('events').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.duelId, t.turn] })],
);

/** Classement de duel (Elo caché, rang visible) par saison du jeu ; `season_key` 0 hors saison. */
export const duelRatings = pgTable(
  'duel_ratings',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonKey: integer('season_key').notNull().default(0),
    rating: integer('rating').notNull().default(1000),
    games: integer('games').notNull().default(0),
    wins: integer('wins').notNull().default(0),
    losses: integer('losses').notNull().default(0),
    draws: integer('draws').notNull().default(0),
    peak: integer('peak').notNull().default(1000),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seasonKey] }),
    index('duel_ratings_board_idx').on(t.seasonKey, t.rating.desc()),
  ],
);

/**
 * Défi entre deux joueurs (duel amical, sans classement ni récompense) : envoyé avec le deck du
 * joueur qui défie, accepté avec celui du joueur défié. Expire au bout de quelques minutes.
 */
export const duelChallenges = pgTable(
  'duel_challenges',
  {
    id: serial('id').primaryKey(),
    fromUser: integer('from_user')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    toUser: integer('to_user')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fromDeckId: integer('from_deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    duelId: bigint('duel_id', { mode: 'number' }).references(() => duels.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    check(
      'duel_challenges_status_check',
      sql`${t.status} in ('pending', 'accepted', 'declined', 'cancelled', 'expired')`,
    ),
    check('duel_challenges_self_check', sql`${t.fromUser} <> ${t.toUser}`),
    index('duel_challenges_to_idx').on(t.toUser, t.status),
    index('duel_challenges_from_idx').on(t.fromUser, t.status),
  ],
);

/**
 * Profil public (spec §25.4, lot 5) : avatar pixel (icône + couleur), titre choisi parmi ses
 * cosmétiques, confidentialité, activité masquée du fil global.
 */
export const userProfiles = pgTable(
  'user_profiles',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    avatar: text('avatar').notNull().default('logo'),
    avatarColor: text('avatar_color').notNull().default('#4FE3D1'),
    /** Photo de profil : `icon` (avatar pixel ci-dessus), `card` (une de ses cartes), `upload`. */
    avatarSource: text('avatar_source').notNull().default('icon'),
    avatarCopyId: bigint('avatar_copy_id', { mode: 'number' }),
    avatarUploadId: integer('avatar_upload_id'),
    /** Image vue par les autres (jaquette ou image validée), `null` = avatar pixel. */
    avatarImage: text('avatar_image'),
    /** Référence d'un cosmétique `title` du joueur (`S0:title:…`), affiché sous le pseudo. */
    titleRef: text('title_ref'),
    /** Objets de profil achetés en Octets (12/12) : cadre d'avatar, fond, dos de carte. */
    frameRef: text('frame_ref'),
    backgroundRef: text('background_ref'),
    cardBackRef: text('card_back_ref'),
    /** `public`, `friends` (amis seulement) ou `private`. */
    privacy: text('privacy').notNull().default('public'),
    hideActivity: boolean('hide_activity').notNull().default(false),
    /**
     * Me mentionner sur Discord quand je tire une grosse carte (26/10) : `null` = suivre la
     * confidentialité (mention si profil public), sinon le choix du joueur.
     */
    discordMention: boolean('discord_mention'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('user_profiles_privacy_check', sql`${t.privacy} in ('public', 'friends', 'private')`),
  ],
);

/** Vitrine : 6 exemplaires choisis, 12 pour les abonnés Pixpedia+ (finition et édition gardées). */
export const profileShowcase = pgTable(
  'profile_showcase',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    slot: smallint('slot').notNull(),
    copyId: bigint('copy_id', { mode: 'number' })
      .notNull()
      .references(() => userCards.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.slot] }),
    check('profile_showcase_slot_check', sql`${t.slot} between 1 and 12`),
  ],
);

/** Amitié entre deux comptes (`user_low` < `user_high`), demandée puis acceptée. */
export const friendships = pgTable(
  'friendships',
  {
    userLow: integer('user_low')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userHigh: integer('user_high')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    requestedBy: integer('requested_by').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    acceptedAt: timestamptz('accepted_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userLow, t.userHigh] }),
    check('friendships_order_check', sql`${t.userLow} < ${t.userHigh}`),
    check('friendships_status_check', sql`${t.status} in ('pending', 'accepted')`),
    index('friendships_high_idx').on(t.userHigh),
  ],
);

/** Blocage : masque tout entre les deux comptes (profil, fil, défis, demandes). */
export const userBlocks = pgTable(
  'user_blocks',
  {
    blocker: integer('blocker')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blocked: integer('blocked')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.blocker, t.blocked] }),
    index('user_blocks_blocked_idx').on(t.blocked),
  ],
);

/**
 * Fil d'activité généré par le jeu (§25.5), sans texte libre : tirage Boss final ou Hall of
 * Fame, set terminé, rang de duel atteint, clan rejoint…
 */
export const activity = pgTable(
  'activity',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    cardId: integer('card_id').references(() => cards.id),
    /** Détails affichés (nom du set, rang, finition…), jamais de texte saisi par un joueur. */
    payload: jsonb('payload').notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'activity_kind_check',
      sql`${t.kind} in ('drop_hof', 'drop_final', 'set_complete', 'duel_rank', 'clan_join', 'clan_chest')`,
    ),
    index('activity_user_idx').on(t.userId, t.createdAt.desc()),
    index('activity_created_idx').on(t.createdAt.desc()),
  ],
);

/** Réaction prédéfinie (🔥 GG 👑 😱 🫡), une par joueur et par entrée du fil. */
export const activityReactions = pgTable(
  'activity_reactions',
  {
    activityId: bigint('activity_id', { mode: 'number' })
      .notNull()
      .references(() => activity.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reaction: text('reaction').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.activityId, t.userId] }),
    check(
      'activity_reactions_check',
      sql`${t.reaction} in ('fire', 'gg', 'crown', 'wow', 'salute')`,
    ),
  ],
);

/** Notifications du joueur (demande d'ami, défi de duel…), lues ou non. */
export const notifications = pgTable(
  'notifications',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default({}),
    readAt: timestamptz('read_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.createdAt.desc())],
);

/**
 * Notifications du téléphone et de l'ordinateur (20/12) : une ligne par appareil qui a accepté.
 * L'adresse appartient au navigateur ; un appareil suit le compte connecté dessus.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('push_subscriptions_user_idx').on(t.userId)],
);

/** Alertes de packs déjà montrées dans le jeu ou envoyées (téléphone, Discord), par joueur. */
export const packNoticeState = pgTable('pack_notice_state', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  shownKeys: jsonb('shown_keys').$type<string[]>().notNull().default([]),
  sentKeys: jsonb('sent_keys').$type<string[]>().notNull().default([]),
  /** Jour (Paris) du compteur `sent_today`. */
  day: text('day').notNull().default(''),
  sentToday: integer('sent_today').notNull().default(0),
  lastSentAt: timestamptz('last_sent_at'),
});

/**
 * Clans (lot 5, §25.6) : nom (règle de format des pseudos), tag de 3-4 caractères, emblème et
 * devise choisis dans des listes (aucun texte libre en dehors du nom).
 */
export const clans = pgTable(
  'clans',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    tag: text('tag').notNull(),
    emblem: text('emblem').notNull(),
    emblemColor: text('emblem_color').notNull(),
    /** Clé d'une devise prédéfinie (`CLAN_MOTTOS`). */
    motto: text('motto').notNull(),
    /** `open` (entrée libre), `request` (sur demande) ou `invite` (sur invitation). */
    recruit: text('recruit').notNull().default('open'),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('clans_name_unique').on(sql`lower(${t.name})`),
    uniqueIndex('clans_tag_unique').on(sql`upper(${t.tag})`),
    check('clans_recruit_check', sql`${t.recruit} in ('open', 'request', 'invite')`),
  ],
);

/** Un joueur est dans un clan au plus (clé primaire sur le joueur). */
export const clanMembers = pgTable(
  'clan_members',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    clanId: integer('clan_id')
      .notNull()
      .references(() => clans.id, { onDelete: 'cascade' }),
    /** `leader`, `officer` ou `member`. */
    role: text('role').notNull().default('member'),
    joinedAt: timestamptz('joined_at').notNull().defaultNow(),
  },
  (t) => [
    index('clan_members_clan_idx').on(t.clanId),
    check('clan_members_role_check', sql`${t.role} in ('leader', 'officer', 'member')`),
  ],
);

/** Demandes d'entrée (`request`) et invitations (`invite`) en attente. */
export const clanRequests = pgTable(
  'clan_requests',
  {
    clanId: integer('clan_id')
      .notNull()
      .references(() => clans.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    invitedBy: integer('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.clanId, t.userId] }),
    index('clan_requests_user_idx').on(t.userId),
    check('clan_requests_kind_check', sql`${t.kind} in ('request', 'invite')`),
  ],
);

/** Délai avant de rejoindre un autre clan après un départ (48 h, validé le 14/10). */
export const clanCooldowns = pgTable('clan_cooldowns', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  until: timestamptz('until').notNull(),
});

/** Objectifs de la semaine (3), cibles calculées à leur création selon la taille du clan. */
export const clanObjectives = pgTable(
  'clan_objectives',
  {
    clanId: integer('clan_id')
      .notNull()
      .references(() => clans.id, { onDelete: 'cascade' }),
    /** Lundi de la semaine (heure de Paris), `YYYY-MM-DD`. */
    week: text('week').notNull(),
    idx: smallint('idx').notNull(),
    type: text('type').notNull(),
    target: integer('target').notNull(),
    progress: integer('progress').notNull().default(0),
    completedAt: timestamptz('completed_at'),
  },
  (t) => [primaryKey({ columns: [t.clanId, t.week, t.idx] })],
);

/** Participation de chaque membre à la semaine (membre actif = au moins un point). */
export const clanContributions = pgTable(
  'clan_contributions',
  {
    clanId: integer('clan_id')
      .notNull()
      .references(() => clans.id, { onDelete: 'cascade' }),
    week: text('week').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    points: integer('points').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.clanId, t.week, t.userId] })],
);

/** Coffres ouverts : un par membre et par semaine terminée. */
export const clanChests = pgTable(
  'clan_chests',
  {
    clanId: integer('clan_id')
      .notNull()
      .references(() => clans.id, { onDelete: 'cascade' }),
    week: text('week').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contents: jsonb('contents').notNull(),
    openedAt: timestamptz('opened_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.week, t.userId] })],
);

/**
 * Comptes liés (§25.3.1) : un compte Discord = un groupe de 5 comptes Pixpedia au plus, avec
 * un compte principal (seul classé). Une ligne par Discord : pseudo, compte actif du bot,
 * option de rappel en message privé, changements de principal de la saison.
 */
export const discordAccounts = pgTable('discord_accounts', {
  discordId: text('discord_id').primaryKey(),
  username: text('username').notNull(),
  /** Rappel des packs de saison à 23 h en message privé (lu par le bot). */
  dmSeasonReminder: boolean('dm_season_reminder').notNull().default(false),
  /** Compte utilisé par les commandes du bot (`/switch`), indépendant du site. */
  botActiveUserId: integer('bot_active_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  /** Saison du dernier changement de principal, et nombre de changements dans cette saison. */
  primaryChangedSeasonId: integer('primary_changed_season_id'),
  primaryChanges: integer('primary_changes').notNull().default(0),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

export const discordLinks = pgTable(
  'discord_links',
  {
    discordId: text('discord_id')
      .notNull()
      .references(() => discordAccounts.discordId, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    linkedAt: timestamptz('linked_at').notNull().defaultNow(),
    isPrimary: boolean('is_primary').notNull().default(false),
    /** Quête « utiliser /profil » (retours D3) : posé par l'API interne quand le bot le sert. */
    profileUsedAt: timestamptz('profile_used_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userId] }),
    index('discord_links_discord_idx').on(t.discordId),
    uniqueIndex('discord_links_one_primary')
      .on(t.discordId)
      .where(sql`${t.isPrimary}`),
  ],
);

/** Twitch (§25.3.1) : un par compte, partageable seulement entre comptes du même groupe Discord. */
export const twitchLinks = pgTable(
  'twitch_links',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    twitchId: text('twitch_id').notNull(),
    username: text('username').notNull(),
    linkedAt: timestamptz('linked_at').notNull().defaultNow(),
  },
  (t) => [index('twitch_links_twitch_idx').on(t.twitchId)],
);

/**
 * Délais après une déliaison (30 jours) : un compte délié d'un Discord ne rejoint pas un autre
 * Discord, un Twitch délié ne se relie pas à un autre compte. Levables par un admin.
 */
export const linkCooldowns = pgTable(
  'link_cooldowns',
  {
    id: serial('id').primaryKey(),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    unlinkedAt: timestamptz('unlinked_at').notNull().defaultNow(),
    liftedAt: timestamptz('lifted_at'),
    liftedBy: integer('lifted_by'),
  },
  (t) => [
    index('link_cooldowns_user_idx').on(t.userId),
    index('link_cooldowns_external_idx').on(t.provider, t.externalId),
    check('link_cooldowns_provider_check', sql`${t.provider} in ('discord', 'twitch')`),
  ],
);

/** Webhooks vers le bot Discord (signés HMAC), envoyés par le job `bot-webhooks`. */
export const botWebhooks = pgTable(
  'bot_webhooks',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    nextAt: timestamptz('next_at').notNull().defaultNow(),
    sentAt: timestamptz('sent_at'),
    lastError: text('last_error'),
    /** Clé anti-doublon (« match_soon:12 ») : un même événement n'est mis en file qu'une fois. */
    dedupeKey: text('dedupe_key').unique(),
  },
  (t) => [
    index('bot_webhooks_pending_idx')
      .on(t.nextAt)
      .where(sql`${t.sentAt} is null`),
  ],
);

/** Appels du bot à l'API interne (état du bot dans le back-office). */
export const botCommandsLog = pgTable(
  'bot_commands_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    route: text('route').notNull(),
    discordId: text('discord_id'),
    status: integer('status').notNull(),
    error: text('error'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('bot_commands_log_created_idx').on(t.createdAt.desc())],
);

/** Plus tard (après la bêta) : jeton du mode streamer (`/stream/:userId` dans OBS). */
export const streamerTokens = pgTable('streamer_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  revokedAt: timestamptz('revoked_at'),
});

/** États OAuth en cours (anti-CSRF), valables 10 minutes, effacés à l'usage. */
export const oauthStates = pgTable('oauth_states', {
  state: text('state').primaryKey(),
  provider: text('provider').notNull(),
  /** `link` (joueur connecté qui lie son compte) ou `login`. */
  mode: text('mode').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  /** Mode `prereg` : la pré-inscription qui lie son Discord (retours D1). */
  preregId: bigint('prereg_id', { mode: 'number' }),
  expiresAt: timestamptz('expires_at').notNull(),
});

/**
 * Pré-inscription (retours D1) : email confirmé en double opt-in, pseudo réservé, Discord en
 * option, source suivie. Récompenses communautaires données à la création du compte (même email
 * ou même Discord). Effacée 6 mois après l'ouverture sans compte, ou en un clic.
 */
export const preregistrations = pgTable(
  'preregistrations',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    email: text('email').notNull().unique(),
    username: text('username').notNull(),
    /** direct | discord | twitch | referral */
    source: text('source').notNull().default('direct'),
    referralCode: text('referral_code'),
    consentAt: timestamptz('consent_at').notNull(),
    confirmTokenHash: text('confirm_token_hash'),
    confirmedAt: timestamptz('confirmed_at'),
    /** Lien de désinscription en un clic (jeton haché). */
    unsubscribeTokenHash: text('unsubscribe_token_hash').notNull(),
    discordId: text('discord_id'),
    discordUsername: text('discord_username'),
    inviteCode: text('invite_code'),
    invitedAt: timestamptz('invited_at'),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    rewardedAt: timestamptz('rewarded_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'preregistrations_source_check',
      sql`${t.source} in ('direct', 'discord', 'twitch', 'referral')`,
    ),
    uniqueIndex('preregistrations_username_idx').on(sql`lower(${t.username})`),
    index('preregistrations_discord_idx').on(t.discordId),
  ],
);

/**
 * Images de profil importées (lot 5) : ré-encodées par le serveur (WebP 256 px, sans
 * métadonnées), **visibles des autres seulement après validation** dans le back-office.
 */
export const avatarUploads = pgTable(
  'avatar_uploads',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    image: bytea('image').notNull(),
    /** `pending`, `approved` ou `rejected`. */
    status: text('status').notNull().default('pending'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    reviewedAt: timestamptz('reviewed_at'),
    reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('avatar_uploads_status_idx').on(t.status, t.createdAt),
    index('avatar_uploads_user_idx').on(t.userId),
    check('avatar_uploads_status_check', sql`${t.status} in ('pending', 'approved', 'rejected')`),
  ],
);

/**
 * Échanges carte contre carte (lot 6, §5.8) : proposés par un joueur, acceptés par l'autre,
 * exécutés dans une transaction. Seulement des doublons libres (jamais le dernier exemplaire,
 * ni une carte liée, Arène, forgée ou de saison). Statuts : pending, accepted, declined,
 * cancelled, expired, failed (un exemplaire n'était plus là à l'acceptation).
 */
export const trades = pgTable(
  'trades',
  {
    id: serial('id').primaryKey(),
    fromUser: integer('from_user')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    toUser: integer('to_user')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    decidedAt: timestamptz('decided_at'),
  },
  (t) => [
    index('trades_from_idx').on(t.fromUser, t.createdAt.desc()),
    index('trades_to_idx').on(t.toUser, t.createdAt.desc()),
    check(
      'trades_status_check',
      sql`${t.status} in ('pending', 'accepted', 'declined', 'cancelled', 'expired', 'failed')`,
    ),
  ],
);

/** Cartes d'un échange : `give` (du proposant) ou `take` (de l'autre joueur), un exemplaire chacune. */
export const tradeItems = pgTable(
  'trade_items',
  {
    tradeId: integer('trade_id')
      .notNull()
      .references(() => trades.id, { onDelete: 'cascade' }),
    side: text('side').notNull(),
    idx: smallint('idx').notNull(),
    /** Ligne d'exemplaires d'origine (revérifiée à l'acceptation). */
    copyId: bigint('copy_id', { mode: 'number' }).references(() => userCards.id, {
      onDelete: 'set null',
    }),
    /** Copie de la carte proposée, pour l'historique. */
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    finish: text('finish').notNull(),
    combat: boolean('combat').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.tradeId, t.side, t.idx] }),
    check('trade_items_side_check', sql`${t.side} in ('give', 'take')`),
  ],
);

/**
 * Dons de cartes (`FEATURE_GIFTS`, décision du 06/12 qui remplace §25.8) : un joueur offre des
 * doublons libres à un autre, sans contrepartie ni acceptation. Garde-fous des échanges
 * (ancienneté, limite du jour, confirmation renforcée), jamais entre comptes liés.
 */
export const gifts = pgTable(
  'gifts',
  {
    id: serial('id').primaryKey(),
    /** Joueur qui offre ; `null` pour un don de l'équipe (`admin_id`). */
    fromUser: integer('from_user').references(() => users.id, { onDelete: 'cascade' }),
    toUser: integer('to_user')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Don de l'équipe (12/12) : admin qui donne, `null` pour une commande lancée sur le serveur. */
    adminId: integer('admin_id').references(() => users.id, { onDelete: 'set null' }),
    /** Motif obligatoire d'un don de l'équipe (compensation, récompense d'événement…). */
    reason: text('reason'),
    /** Cartes données liées (non échangeables) : vrai par défaut pour un don de l'équipe. */
    bound: boolean('bound').notNull().default(false),
    /** Envoi groupé (« tous les joueurs », liste) : même clé pour tous les dons du lot. */
    batch: text('batch'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('gifts_from_idx').on(t.fromUser, t.createdAt.desc()),
    index('gifts_to_idx').on(t.toUser, t.createdAt.desc()),
    index('gifts_created_idx').on(t.createdAt.desc()),
    // Un joueur offre, ou l'équipe donne avec un motif : jamais ni l'un ni l'autre.
    check(
      'gifts_source_check',
      sql`${t.fromUser} is not null or (${t.reason} is not null and length(trim(${t.reason})) >= 3)`,
    ),
    // Un même joueur ne reçoit qu'une fois un envoi groupé (relance sans doublon).
    uniqueIndex('gifts_batch_user_idx')
      .on(t.batch, t.toUser)
      .where(sql`${t.batch} is not null`),
  ],
);

/** Cartes d'un don, un exemplaire par ligne (copie pour l'historique). */
export const giftItems = pgTable(
  'gift_items',
  {
    giftId: integer('gift_id')
      .notNull()
      .references(() => gifts.id, { onDelete: 'cascade' }),
    idx: smallint('idx').notNull(),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    finish: text('finish').notNull(),
    combat: boolean('combat').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.giftId, t.idx] })],
);

/** Succès atteints (lot 6, §5.8) : un palier par mesure, gardé pour toujours. */
export const userAchievements = pgTable(
  'user_achievements',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    metric: text('metric').notNull(),
    tier: smallint('tier').notNull(),
    shards: integer('shards').notNull().default(0),
    achievedAt: timestamptz('achieved_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.metric, t.tier] })],
);

/**
 * Marché (§17.5) : une annonce = un exemplaire mis en vente, **retiré de la collection du
 * vendeur** (séquestre) jusqu'à la vente, l'annulation ou l'expiration. Statuts : active, sold,
 * cancelled, expired. Prix et taxe en coins ; aucun retrait en euros.
 */
export const marketListings = pgTable(
  'market_listings',
  {
    id: serial('id').primaryKey(),
    sellerId: integer('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cardId: integer('card_id')
      .notNull()
      .references(() => cards.id),
    finish: text('finish').notNull(),
    combat: boolean('combat').notNull().default(false),
    /** Édition tirée (remake…) de l'exemplaire, rendue avec lui. */
    editionGameId: integer('edition_game_id'),
    price: integer('price').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    buyerId: integer('buyer_id').references(() => users.id, { onDelete: 'set null' }),
    soldAt: timestamptz('sold_at'),
    fee: integer('fee'),
  },
  (t) => [
    index('market_listings_active_idx').on(t.status, t.cardId, t.price),
    index('market_listings_seller_idx').on(t.sellerId, t.createdAt.desc()),
    index('market_listings_sold_idx').on(t.cardId, t.soldAt.desc()),
    check(
      'market_listings_status_check',
      sql`${t.status} in ('active', 'sold', 'cancelled', 'expired')`,
    ),
    check('market_listings_price_check', sql`${t.price} > 0`),
  ],
);

/** Validations « prêt » d'un événement (2 admins distincts), effacées à chaque changement. */
export const eventApprovals = pgTable(
  'event_approvals',
  {
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    adminId: integer('admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    approvedAt: timestamptz('approved_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.adminId] })],
);

/** Annonces programmées d'un événement (Discord et bannière d'accueil). */
export const eventAnnouncements = pgTable(
  'event_announcements',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    at: timestamptz('at').notNull(),
    text: text('text').notNull(),
    sentAt: timestamptz('sent_at'),
  },
  (t) => [index('event_announcements_due_idx').on(t.sentAt, t.at)],
);

/**
 * Matchs d'un événement esport. Pronostics verrouillés à `starts_at` ; résultat saisi par un
 * admin (`entered_by`) et confirmé par un deuxième (`confirmed_by`) avant toute distribution.
 * `outsider` désigné par l'équipe avant l'ouverture (§18.4). Statuts : scheduled, played,
 * cancelled (pronostics remboursés).
 */
export const eventMatches = pgTable(
  'event_matches',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    phase: text('phase').notNull(),
    startsAt: timestamptz('starts_at').notNull(),
    teamA: text('team_a').notNull(),
    teamB: text('team_b').notNull(),
    outsider: text('outsider'),
    status: text('status').notNull().default('scheduled'),
    /** Vainqueur saisi (`a` ou `b`), en attente de confirmation tant que `confirmed_by` est vide. */
    winner: text('winner'),
    enteredBy: integer('entered_by').references(() => users.id, { onDelete: 'set null' }),
    confirmedBy: integer('confirmed_by').references(() => users.id, { onDelete: 'set null' }),
    confirmedAt: timestamptz('confirmed_at'),
  },
  (t) => [
    index('event_matches_event_idx').on(t.eventId, t.startsAt),
    check(
      'event_matches_outsider_check',
      sql`${t.outsider} is null or ${t.outsider} in ('a', 'b')`,
    ),
    check('event_matches_winner_check', sql`${t.winner} is null or ${t.winner} in ('a', 'b')`),
    check('event_matches_status_check', sql`${t.status} in ('scheduled', 'played', 'cancelled')`),
  ],
);

/** Pronostics (gratuits) : un par joueur et par match, modifiable jusqu'au début du match. */
export const eventPredictions = pgTable(
  'event_predictions',
  {
    matchId: integer('match_id')
      .notNull()
      .references(() => eventMatches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    pick: text('pick').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Récompense versée (pack d'événement, bonus outsider) après confirmation du résultat. */
    rewardedAt: timestamptz('rewarded_at'),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.userId] }),
    check('event_predictions_pick_check', sql`${t.pick} in ('a', 'b')`),
  ],
);

/** Collections d'un événement (par groupe, région ou phase). */
export const eventCollections = pgTable('event_collections', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id')
    .notNull()
    .references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  idx: smallint('idx').notNull().default(0),
});

/** Cartes d'équipe : nom en texte, visuel maison (jamais un logo, §18.5). */
export const eventCards = pgTable('event_cards', {
  id: serial('id').primaryKey(),
  collectionId: integer('collection_id')
    .notNull()
    .references(() => eventCollections.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  artworkRef: text('artwork_ref'),
});

/** Cartes d'événement obtenues : toujours liées au compte (ni échange, ni marché). */
export const userEventCards = pgTable(
  'user_event_cards',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventCardId: integer('event_card_id')
      .notNull()
      .references(() => eventCards.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1),
    obtainedAt: timestamptz('obtained_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventCardId] })],
);

/**
 * Participation à un événement (pronostic, pack thématique, contribution à l'objectif) : base
 * du cosmétique de participation, du plafond du bonus outsider et des packs du jour.
 */
export const eventParticipants = pgTable(
  'event_participants',
  {
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    joinedAt: timestamptz('joined_at').notNull().defaultNow(),
    outsiderCoins: integer('outsider_coins').notNull().default(0),
    contribution: integer('contribution').notNull().default(0),
    rewardedAt: timestamptz('rewarded_at'),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] })],
);

/** Visuels maison des cartes d'équipe et des cosmétiques d'événement (jamais un logo, §18.5). */
export const eventArtworks = pgTable('event_artworks', {
  id: serial('id').primaryKey(),
  image: bytea('image').notNull(),
  uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

/**
 * Parrainages (lot 8, §22) : un filleul a au plus un parrain, choisi à l'inscription ou dans
 * les 7 jours. Statuts : pending, validated (7 jours actifs), rejected (même appareil),
 * review (trop de filleuls sur la même adresse, décision dans le back-office).
 */
export const referrals = pgTable(
  'referrals',
  {
    id: serial('id').primaryKey(),
    referrerId: integer('referrer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refereeId: integer('referee_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    reason: text('reason'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    validatedAt: timestamptz('validated_at'),
    /** Première collection (set) terminée par le filleul : 2e pack du parrain. */
    collectionAt: timestamptz('collection_at'),
    /** Packs dus au parrain (validation, collection), versés au plus 1 par semaine. */
    packsOwed: integer('packs_owed').notNull().default(0),
  },
  (t) => [
    index('referrals_referrer_idx').on(t.referrerId),
    check(
      'referrals_status_check',
      sql`${t.status} in ('pending', 'validated', 'rejected', 'review')`,
    ),
  ],
);

/** Empreintes d'appareil (hachées) vues à l'inscription et à la connexion : anti-abus du parrainage. */
export const userDevices = pgTable(
  'user_devices',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fingerprint: text('fingerprint').notNull(),
    firstSeenAt: timestamptz('first_seen_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.fingerprint] }),
    index('user_devices_fp_idx').on(t.fingerprint),
  ],
);

/** Versements de pack au parrain (plafond hebdomadaire) et libération des cartes de bienvenue. */
export const referralGrants = pgTable(
  'referral_grants',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Lundi de la semaine (Paris). */
    week: text('week').notNull(),
    grantedAt: timestamptz('granted_at').notNull().defaultNow(),
  },
  (t) => [index('referral_grants_user_week_idx').on(t.userId, t.week)],
);

/** Ouvertures de pack de bienvenue dont les cartes ont été libérées (après 30 jours). */
export const welcomeUnbinds = pgTable('welcome_unbinds', {
  openingId: bigint('opening_id', { mode: 'number' })
    .primaryKey()
    .references(() => packOpenings.id, { onDelete: 'cascade' }),
  unboundAt: timestamptz('unbound_at').notNull().defaultNow(),
});

/**
 * Traductions des descriptions (lot 9, §24) : une ligne par jeu et par langue. `source` :
 * `libretranslate` (automatique) ou `manual` (corrigée dans le back-office, jamais écrasée).
 * `source_hash` : empreinte du texte anglais traduit ; s'il change, l'automatique est refait et
 * la manuelle signalée « à revoir ». Les noms des jeux ne sont jamais traduits.
 */
export const gameTranslations = pgTable(
  'game_translations',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    lang: text('lang').notNull(),
    summary: text('summary').notNull(),
    source: text('source').notNull(),
    sourceHash: text('source_hash').notNull(),
    needsReview: boolean('needs_review').notNull().default(false),
    translatedAt: timestamptz('translated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.lang] }),
    check(
      'game_translations_source_check',
      sql`${t.source} in ('libretranslate', 'deepl', 'claude', 'manual')`,
    ),
  ],
);

/* ---------- Dashboard admin (partie B) ---------- */

/**
 * Sessions du dashboard admin : à part de la session de jeu (cookie `pixpedia_admin`), 8 h,
 * valides seulement après la double authentification (`verified_at`). `reauth_at` : dernier
 * code saisi, exigé de moins de 5 minutes pour les actions sensibles.
 */
export const adminSessions = pgTable(
  'admin_sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    verifiedAt: timestamptz('verified_at'),
    reauthAt: timestamptz('reauth_at'),
    ipHash: text('ip_hash'),
  },
  (t) => [index('admin_sessions_user_idx').on(t.userId)],
);

/** Double authentification (TOTP) : secret chiffré (AES-256-GCM, `ADMIN_TOTP_KEY`). */
export const staffTotp = pgTable('staff_totp', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secretEnc: text('secret_enc').notNull(),
  confirmedAt: timestamptz('confirmed_at'),
  /** Dernier pas de 30 s accepté : un code ne sert qu'une fois. */
  lastStep: bigint('last_step', { mode: 'number' }),
});

/** Codes de secours (10, à usage unique, hachés). */
export const staffRecoveryCodes = pgTable(
  'staff_recovery_codes',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamptz('used_at'),
  },
  (t) => [index('staff_recovery_codes_user_idx').on(t.userId)],
);

/**
 * Connexions au jeu (fiche joueur du dashboard), gardées 30 jours : moyen, empreinte de
 * l'adresse (jamais l'adresse), navigateur abrégé.
 */
export const loginEvents = pgTable(
  'login_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** password | discord | twitch | switch */
    method: text('method').notNull(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('login_events_user_idx').on(t.userId, t.createdAt.desc()),
    index('login_events_created_idx').on(t.createdAt),
  ],
);

/**
 * Tâches lancées depuis le dashboard (import IGDB, simulations, jobs) : exécutées une à une par
 * le worker (job `admin-requests`), sortie gardée pour l'affichage.
 */
export const adminJobRequests = pgTable(
  'admin_job_requests',
  {
    id: serial('id').primaryKey(),
    /** job | sim-economy | sim-duel */
    kind: text('kind').notNull(),
    params: jsonb('params').notNull().default({}),
    requestedBy: integer('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamptz('requested_at').notNull().defaultNow(),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
    /** pending | running | done | error */
    status: text('status').notNull().default('pending'),
    output: text('output'),
  },
  (t) => [
    index('admin_job_requests_pending_idx')
      .on(t.requestedAt)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/** Historique des réglages d'économie : valeur avant et après, auteur, raison. */
export const economyConfigHistory = pgTable(
  'economy_config_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    seasonId: integer('season_id'),
    key: text('key').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    adminId: integer('admin_id'),
    reason: text('reason'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('economy_config_history_key_idx').on(t.key, t.createdAt.desc())],
);

/**
 * Réglages du site modifiables depuis le dashboard (hors équilibrage) : message de maintenance,
 * plafond de comptes de la bêta.
 */
export const siteSettings = pgTable('site_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

/** Liste d'attente de la bêta fermée : adresse laissée sur la page d'inscription. */
export const betaWaitlist = pgTable(
  'beta_waitlist',
  {
    id: serial('id').primaryKey(),
    email: text('email').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Code d'invitation envoyé ou donné (dashboard). */
    inviteCode: text('invite_code'),
    invitedAt: timestamptz('invited_at'),
  },
  (t) => [uniqueIndex('beta_waitlist_email_idx').on(sql`lower(${t.email})`)],
);

/** Indicateurs du jour (§26.12), calculés chaque nuit par le job `daily-stats`. */
export const dailyStats = pgTable(
  'daily_stats',
  {
    day: date('day', { mode: 'string' }).notNull(),
    metric: text('metric').notNull(),
    value: real('value'),
    computedAt: timestamptz('computed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric] })],
);

/**
 * « Demande à Pix » (25/10) : fiches d'aide, amorcées depuis `docs/aide/*.md` (slug absent
 * seulement : une fiche corrigée dans le dashboard n'est jamais écrasée), éditables ensuite.
 */
export const helpArticles = pgTable('help_articles', {
  slug: text('slug').primaryKey(),
  title: text('title').notNull(),
  questions: text('questions')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  keywords: text('keywords')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  pages: text('pages')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  body: text('body').notNull(),
  active: boolean('active').notNull().default(true),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  /** Admin qui l'a modifiée (sans clé étrangère, comme les saisons). */
  updatedBy: integer('updated_by'),
});

/** Questions posées à Pix : statistiques et « questions sans réponse » (30 jours de texte). */
export const helpQueries = pgTable(
  'help_queries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    query: text('query').notNull(),
    page: text('page'),
    /** Première fiche proposée, `null` si Pix n'a rien trouvé. */
    articleSlug: text('article_slug'),
    /** 👍 / 👎 du joueur sur la réponse, `null` sans avis. */
    helpful: boolean('helpful'),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('help_queries_created_idx').on(t.createdAt)],
);

/**
 * Tenues de Pix (25/10) : calques 12×16 par emplacement (tête, visage, corps, main, aura) et
 * expressions à débloquer (`mood`). Toujours gratuites, liées au compte, jamais vendues ni
 * échangées (aucune table d'échange ou de marché ne les référence). `source` : comment on
 * l'obtient (`pass:press-start:10`, `hof:10`, `tutorial`, `beta:S0`, `clan`, `event:CODE`,
 * `quest:CODE`, `secret`, `season_set`, `first_hof`, `admin`). Livrées par le code, ajoutées
 * dans le dashboard ensuite.
 */
export const pixItems = pgTable(
  'pix_items',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    slot: text('slot').notNull(),
    name: text('name').notNull(),
    /** 16 lignes de 12 caractères de la palette de Pix (vide pour une expression). */
    grid: text('grid')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    effect: text('effect'),
    source: text('source').notNull(),
    seasonId: integer('season_id'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'pix_items_slot_check',
      sql`${t.slot} in ('head', 'face', 'body', 'hand', 'aura', 'mood')`,
    ),
  ],
);

export const userPixItems = pgTable(
  'user_pix_items',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => pixItems.id, { onDelete: 'cascade' }),
    obtainedAt: timestamptz('obtained_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);

/** Apparence de Pix choisie par le joueur (« Mon Pix ») : une tenue par emplacement. */
export const userPix = pgTable('user_pix', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  head: integer('head').references(() => pixItems.id, { onDelete: 'set null' }),
  face: integer('face').references(() => pixItems.id, { onDelete: 'set null' }),
  body: integer('body').references(() => pixItems.id, { onDelete: 'set null' }),
  hand: integer('hand').references(() => pixItems.id, { onDelete: 'set null' }),
  aura: integer('aura').references(() => pixItems.id, { onDelete: 'set null' }),
  profileMood: text('profile_mood').notNull().default('neutral'),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

/**
 * Règles du serveur Discord (25/10) : une ligne par version, éditée dans le dashboard (la
 * première vient de `server-layout.json`). Le bot publie toujours la dernière.
 */
export const discordRules = pgTable('discord_rules', {
  id: serial('id').primaryKey(),
  fr: text('fr').array().notNull(),
  en: text('en').array().notNull(),
  createdBy: integer('created_by'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

/**
 * Annonces Discord testées (25/10) : empreinte de la version exacte (titre, texte, image,
 * bouton, mention) envoyée dans #staff-annonces-test. Publier ou programmer exige un test.
 */
export const announcementTests = pgTable('announcement_tests', {
  hash: text('hash').primaryKey(),
  testedBy: text('tested_by').notNull(),
  testedAt: timestamptz('tested_at').notNull().defaultNow(),
});

/**
 * Brouillons d'annonces (01/11) : préparés à l'avance dans le dashboard (ou par
 * `content-cli announce-draft`), chargés dans l'éditeur pour le test puis la publication.
 * `flags` : lots à ouvrir aux joueurs avant de publier (rappel affiché).
 */
export const announcementDrafts = pgTable('announcement_drafts', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  imageUrl: text('image_url'),
  button: jsonb('button').$type<{ label: string; url: string } | null>(),
  mention: boolean('mention').notNull().default(false),
  everyone: boolean('everyone').notNull().default(false),
  flags: text('flags')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  updatedBy: text('updated_by'),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

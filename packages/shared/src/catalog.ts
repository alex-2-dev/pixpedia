import type { GameStatus } from './constants';

/**
 * Types de jeux IGDB retenus (`game_type`) : jeu principal, DLC, extension, extension autonome,
 * remake, remaster. Portages, bundles, mods, épisodes et packs (skins, musiques) exclus
 * (voir docs/decisions.md).
 */
export const INCLUDED_GAME_TYPES = [0, 1, 2, 4, 8, 9] as const;

/**
 * Portages (11) : importés pour servir d'éditions de la carte d'origine (spec §3.3 bis), jamais
 * des cartes. Un portage qui passe tous les filtres est classé `excluded` / `edition:port`.
 */
export const PORT_GAME_TYPE = 11;
/** Types demandés à IGDB à l'import complet : cartes possibles et portages. */
export const IMPORTED_GAME_TYPES = [...INCLUDED_GAME_TYPES, PORT_GAME_TYPE] as const;

/** Contenus additionnels : DLC (1), extension (2), extension autonome (4). */
export const DLC_GAME_TYPE = 1;
export const ADDON_GAME_TYPES = [1, 2, 4] as const;
export type AddonKind = 'dlc' | 'expansion';

/** Badge d'une carte de contenu additionnel, `null` pour un jeu. */
export function addonKind(gameType: number | null | undefined): AddonKind | null {
  if (gameType === DLC_GAME_TYPE) return 'dlc';
  if (gameType === 2 || gameType === 4) return 'expansion';
  return null;
}

/**
 * Les petits DLC (costumes, objets) sont des milliers : seuls ceux qu'au moins quelques joueurs
 * ont notés deviennent des cartes. Les extensions sont toutes gardées.
 */
export const MIN_DLC_VOTES = 5;

const ROMAN: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
};

/** Titre comparable : minuscules, ponctuation retirée, chiffres romains en chiffres (« III » = « 3 »). */
export function normalizeTitle(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map((w) => ROMAN[w] ?? w)
    .join(' ');
}

/**
 * Jeu de base d'une édition : ce qui précède « : » ou « - » (« Baldur's Gate 3: Digital Deluxe
 * Edition » → « baldur s gate 3 »). `null` si le nom n'a pas de suffixe.
 */
export function editionBase(name: string): string | null {
  const cut = name.split(/\s*(?::| - | – )/)[0]!;
  return cut.length < name.trim().length ? normalizeTitle(cut) : null;
}

/**
 * Termes explicites : quarantaine s'ils apparaissent dans le nom **ou** dans les keywords IGDB.
 */
export const EXPLICIT_KEYWORDS = [
  'hentai',
  'eroge',
  'ecchi',
  'nsfw',
  '18+',
  'r18',
  'r-18',
  'porn',
  'porno',
  'pornographic',
  'pornography',
  'xxx',
  'strip poker',
] as const;

/**
 * Termes cherchés dans le **nom** seulement (règle R3). Dans les keywords IGDB, des tags comme
 * « sex work » ou « nudity » décrivent aussi des jeux grand public (BioShock, Mass Effect 2) : spec §4.1.
 */
export const QUARANTINE_KEYWORDS = [
  'hentai',
  'eroge',
  'ero',
  'ecchi',
  'nsfw',
  '18+',
  'r18',
  'r-18',
  'porn',
  'porno',
  'pornographic',
  'xxx',
  'sex',
  'sexy',
  'erotic',
  'lewd',
  'nude',
  'nudity',
  'strip poker',
] as const;

/** Sous ce nombre de votes, un jeu est considéré peu populaire (règle R4). */
export const LOW_POPULARITY_VOTES = 10;

/** Données d'un jeu, déjà normalisées par le worker (noms résolus depuis les ids IGDB). */
export interface ClassifyInput {
  name: string;
  gameType: number | null;
  firstReleaseDate: Date | null;
  hasCover: boolean;
  /** Au moins une plateforme de la liste blanche. */
  hasOfficialPlatform: boolean;
  themeSlugs: readonly string[];
  keywords: readonly string[];
  /** Classification ESRB « Adults Only » présente. */
  esrbAdultsOnly: boolean;
  /** Descripteurs de contenu, en texte (ex. « Strong Sexual Content »). */
  contentDescriptors: readonly string[];
  votes: number;
  /**
   * Votes du jeu de base (édition « Deluxe », DLC ou extension d'un jeu connu) : une édition
   * a peu de votes à elle, ceux du jeu comptent pour la règle R4 (contenu sexuel peu connu).
   */
  baseVotes?: number;
  /** Présent dans `blocked_games`. */
  isBlocked: boolean;
  /**
   * Décision d'un modérateur (`game_moderation`) : `approved` lève la quarantaine automatique
   * (mots-clés, contenu sexuel peu connu), `quarantine` la force. Les règles d'exclusion et
   * d'inclusion s'appliquent toujours.
   */
  moderation?: 'approved' | 'quarantine' | null;
}

export interface Classification {
  status: GameStatus;
  /** Raison lisible, `null` si éligible. Préfixe `content:` ou `inclusion:`. */
  reason: string | null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wholeWords(terms: readonly string[]): RegExp {
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(${terms.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
    'iu',
  );
}

const NAME_RE = wholeWords([...QUARANTINE_KEYWORDS, ...EXPLICIT_KEYWORDS]);
const TAG_RE = wholeWords(EXPLICIT_KEYWORDS);

function firstMatch(re: RegExp, text: string): string | null {
  const m = re.exec(text.normalize('NFKC'));
  return m ? (m[1] as string).toLowerCase() : null;
}

/** Premier mot-clé sensible trouvé dans un nom de jeu, en mot entier. */
export function findQuarantineKeyword(text: string): string | null {
  return firstMatch(NAME_RE, text);
}

/** Premier terme explicite trouvé dans un keyword IGDB, en mot entier. */
export function findExplicitTag(tag: string): string | null {
  return firstMatch(TAG_RE, tag);
}

/**
 * Décide si un jeu devient une carte (spec §3.3 et §4).
 * Ordre : exclusions de contenu (R5, R1, R2), puis critères d'inclusion, puis quarantaine (R3, R4).
 * Principe de prudence : en cas de doute, quarantaine.
 */
export function classifyGame(game: ClassifyInput, now: Date = new Date()): Classification {
  const result = classifyCard(game, now);
  // Un portage propre sert d'édition, sans devenir une carte.
  return game.gameType === PORT_GAME_TYPE && result.status === 'eligible'
    ? { status: 'excluded', reason: 'edition:port' }
    : result;
}

function classifyCard(game: ClassifyInput, now: Date): Classification {
  if (game.isBlocked) return { status: 'excluded', reason: 'content:blocked' };
  if (game.themeSlugs.includes('erotic'))
    return { status: 'excluded', reason: 'content:erotic_theme' };
  if (game.esrbAdultsOnly) return { status: 'excluded', reason: 'content:esrb_adults_only' };

  if (game.gameType === null || !(IMPORTED_GAME_TYPES as readonly number[]).includes(game.gameType))
    return { status: 'excluded', reason: 'inclusion:game_type' };
  if (!game.firstReleaseDate) return { status: 'excluded', reason: 'inclusion:no_release_date' };
  if (game.firstReleaseDate.getTime() > now.getTime())
    return { status: 'excluded', reason: 'inclusion:unreleased' };
  if (!game.hasCover) return { status: 'excluded', reason: 'inclusion:no_cover' };
  if (!game.hasOfficialPlatform) return { status: 'excluded', reason: 'inclusion:platform' };
  if (game.gameType === DLC_GAME_TYPE && game.votes < MIN_DLC_VOTES)
    return { status: 'excluded', reason: 'inclusion:minor_dlc' };

  if (game.moderation === 'quarantine')
    return { status: 'quarantine', reason: 'moderation:manual' };
  if (game.moderation === 'approved') return { status: 'eligible', reason: null };

  const keyword =
    findQuarantineKeyword(game.name) ??
    game.keywords.map(findExplicitTag).find((k) => k !== null) ??
    null;
  if (keyword) return { status: 'quarantine', reason: `content:keyword:${keyword}` };

  const strongSexual = game.contentDescriptors.some((d) => /strong sexual content/i.test(d));
  if (strongSexual && Math.max(game.votes, game.baseVotes ?? 0) < LOW_POPULARITY_VOTES)
    return { status: 'quarantine', reason: 'content:strong_sexual_low_popularity' };

  return { status: 'eligible', reason: null };
}

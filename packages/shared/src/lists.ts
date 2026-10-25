import type { PixPrefs } from './pix/prefs';
import { CODEX_VIEWS, COPY_EDITIONS } from './editions-view';
import { z } from 'zod';
import { FAMILY_KEYS, RARITY_KEYS } from './constants';
import { PLATFORM_WHITELIST } from './platforms';
import { SET_TYPE_KEYS } from './progression';

/**
 * Tri, filtres et recherche des listes (Codex, sets, détail d'un set, catalogue), gardés dans
 * l'URL et dans le profil. Priorité : paramètres de l'URL > préférences du profil > défauts.
 * Une même description sert à lire et écrire l'URL, et à valider ce que le serveur enregistre.
 */
type Field =
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'multi'; values: readonly string[] }
  | { kind: 'text' }
  | { kind: 'flag' };

const one = <const V extends readonly string[]>(values: V) => ({ kind: 'enum' as const, values });
const many = <const V extends readonly string[]>(values: V) => ({ kind: 'multi' as const, values });
const text = { kind: 'text' as const };
const flag = { kind: 'flag' as const };
const DIRS = ['asc', 'desc'] as const;
const PLATFORM_SLUGS = [...PLATFORM_WHITELIST.keys()];

export const LISTS = {
  codex: {
    fields: {
      sort: one(['recent', 'rarity', 'name', 'year', 'copies']),
      dir: one(DIRS),
      rarity: many(RARITY_KEYS),
      family: many(FAMILY_KEYS),
      /** Filtre « Finition / Édition » : Normale, Holo, Full art, Saison, Combat, Arène, VIP. */
      finish: many(COPY_EDITIONS),
      platform: many(PLATFORM_SLUGS),
      dupes: flag,
      search: text,
      /** Mode complet (une vignette par édition) ou compact (une par jeu, par défaut). */
      view: one(CODEX_VIEWS),
    },
    defaults: { sort: 'recent', view: 'compact' },
  },
  sets: {
    fields: {
      type: one(SET_TYPE_KEYS),
      sort: one(['progress', 'size', 'name']),
      dir: one(DIRS),
      search: text,
      /** « Dans quels sets est ce jeu ? » */
      game: text,
    },
    defaults: { type: 'platform', sort: 'progress' },
  },
  setDetail: {
    fields: {
      sort: one(['number', 'rarity', 'name', 'year', 'owned', 'missing']),
      dir: one(DIRS),
      rarity: many(RARITY_KEYS),
      show: one(['all', 'owned', 'missing']),
      q: text,
      /** Cartes possédées : compact (une vignette par jeu) ou complet (une par édition). */
      view: one(CODEX_VIEWS),
    },
    defaults: { sort: 'number', show: 'all', view: 'compact' },
  },
  shop: {
    fields: { q: text, missing: flag },
    defaults: {},
  },
  catalogue: {
    fields: {
      sort: one(['name', 'rarity', 'year']),
      dir: one(DIRS),
      rarity: many(RARITY_KEYS),
      q: text,
    },
    defaults: { sort: 'name' },
  },
} as const satisfies Record<
  string,
  { fields: Record<string, Field>; defaults: Record<string, string> }
>;

export type ListKey = keyof typeof LISTS;

/**
 * Sens naturel de chaque tri (sans `dir` explicite) : récentes, plus rares, A → Z, plus récentes,
 * plus d'exemplaires, numéro croissant… `dir` sert seulement à inverser.
 */
export const NATURAL_DIR: Record<string, 'asc' | 'desc'> = {
  recent: 'desc',
  rarity: 'desc',
  name: 'asc',
  year: 'desc',
  copies: 'desc',
  number: 'asc',
  owned: 'desc',
  missing: 'desc',
  progress: 'desc',
  size: 'desc',
  votes: 'desc',
  reason: 'asc',
};

/** Sens effectif d'un tri. */
export function sortDir(sort: string, dir: string | undefined): 'asc' | 'desc' {
  return dir === 'asc' || dir === 'desc' ? dir : (NATURAL_DIR[sort] ?? 'asc');
}
export const LIST_KEYS = Object.keys(LISTS) as ListKey[];

type FieldValue<F> = F extends { kind: 'multi'; values: readonly (infer V)[] }
  ? V[]
  : F extends { kind: 'enum'; values: readonly (infer V)[] }
    ? V
    : F extends { kind: 'flag' }
      ? boolean
      : string;
/** État d'une liste : seules les valeurs choisies sont présentes. */
export type ListState<K extends ListKey> = {
  -readonly [P in keyof (typeof LISTS)[K]['fields']]?: FieldValue<(typeof LISTS)[K]['fields'][P]>;
};

function fieldSchema(f: Field) {
  switch (f.kind) {
    case 'enum':
      return z.enum(f.values as [string, ...string[]]);
    case 'multi':
      return z.array(z.enum(f.values as [string, ...string[]])).max(f.values.length);
    case 'text':
      return z.string().trim().min(1).max(100);
    case 'flag':
      return z.boolean();
  }
}

/** Schéma zod d'une liste (préférences enregistrées par le serveur). */
export function listSchema(list: ListKey) {
  const fields = LISTS[list].fields as Record<string, Field>;
  return z
    .object(
      Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, fieldSchema(f).optional()])),
    )
    .strict();
}

/** Valeur effective d'un champ : choisie, sinon par défaut. */
export function listValue<K extends ListKey>(list: K, state: ListState<K>, key: string): unknown {
  return (
    (state as Record<string, unknown>)[key] ?? (LISTS[list].defaults as Record<string, string>)[key]
  );
}

/** Lit l'URL : les valeurs inconnues sont ignorées, une à une (un lien abîmé garde le reste). */
export function decodeList<K extends ListKey>(list: K, params: URLSearchParams): ListState<K> {
  const fields = LISTS[list].fields as Record<string, Field>;
  const out: Record<string, unknown> = {};
  for (const [key, f] of Object.entries(fields)) {
    const raw = params.get(key);
    if (raw === null) continue;
    if (f.kind === 'flag') {
      if (raw === '1' || raw === '0') out[key] = raw === '1';
    } else if (f.kind === 'multi') {
      const values = [...new Set(raw.split(',').filter((v) => f.values.includes(v)))];
      if (values.length) out[key] = values;
    } else if (f.kind === 'enum') {
      if (f.values.includes(raw)) out[key] = raw;
    } else if (raw.trim()) {
      out[key] = raw.trim().slice(0, 100);
    }
  }
  return out as ListState<K>;
}

/** Paramètres d'URL d'un état : les valeurs par défaut et les champs vides sont omis. */
export function encodeList<K extends ListKey>(list: K, state: ListState<K>): URLSearchParams {
  const fields = LISTS[list].fields as Record<string, Field>;
  const defaults = LISTS[list].defaults as Record<string, string>;
  const params = new URLSearchParams();
  for (const key of Object.keys(fields)) {
    const value = (state as Record<string, unknown>)[key];
    if (value === undefined || value === false || value === '' || value === defaults[key]) continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else params.set(key, value === true ? '1' : String(value));
  }
  return params;
}

/** L'URL porte-t-elle au moins un paramètre de cette liste ? (sinon, préférences du profil) */
export function hasListParams(list: ListKey, params: URLSearchParams): boolean {
  return Object.keys(LISTS[list].fields).some((key) => params.has(key));
}

/** État à appliquer : URL > préférences du profil > défauts. */
export function resolveList<K extends ListKey>(
  list: K,
  params: URLSearchParams,
  saved: ListState<K> | undefined,
): ListState<K> {
  return hasListParams(list, params) ? decodeList(list, params) : (saved ?? {});
}

/** Préférences du profil : une entrée par liste, plus le menu replié. */
export const preferencesSchema = z.object({
  lists: z
    .object(Object.fromEntries(LIST_KEYS.map((k) => [k, listSchema(k).optional()])))
    .partial(),
  sidebarCollapsed: z.boolean().optional(),
  theme: z.string().optional(),
  sound: z.boolean().optional(),
  soundVolume: z.number().min(0).max(1).optional(),
});
export type Preferences = {
  lists?: { [K in ListKey]?: ListState<K> };
  sidebarCollapsed?: boolean;
  /** Sons du jeu (lot 6), actifs par défaut, et leur volume (0 à 1, 0,5 par défaut). */
  sound?: boolean;
  soundVolume?: number;
  /**
   * Thème d'interface (§26.3 ter) : `auto` (celui de la saison en cours, par défaut),
   * `pixpedia` (thème d'origine) ou le slug d'un thème débloqué.
   */
  theme?: string;
  /** Pix, la mascotte (25/10) : présentation, guide, réglages (`PixPrefs`). */
  pix?: PixPrefs;
};

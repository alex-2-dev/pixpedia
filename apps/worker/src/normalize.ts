import { classifyGame, editionBase, releaseDecade, type Classification } from '@pixpedia/shared';
import type { IgdbGame } from './igdb/types';

export interface ReferenceData {
  officialPlatformIds: ReadonlySet<number>;
  knownPlatformIds: ReadonlySet<number>;
  knownGenreIds: ReadonlySet<number>;
  themeSlugById: ReadonlyMap<number, string>;
  blockedIds: ReadonlySet<number>;
  /** Décisions des modérateurs (`game_moderation`), gardées à chaque réimport. */
  moderation: ReadonlyMap<number, 'approved' | 'quarantine'>;
  /** Votes des jeux éligibles, par titre normalisé (`normalizeTitle`) et par id. */
  votesByTitle: ReadonlyMap<string, number>;
  votesById: ReadonlyMap<number, number>;
}

/**
 * Votes du jeu de base : celui dont le titre précède « : » (édition « Deluxe ») et le jeu
 * principal d'un DLC ou d'une extension. Une édition hérite ainsi de la notoriété de son jeu.
 */
export function baseVotesOf(
  name: string,
  parentGameId: number | null | undefined,
  refs: Pick<ReferenceData, 'votesByTitle' | 'votesById'>,
): number {
  const base = editionBase(name);
  return Math.max(
    base ? (refs.votesByTitle.get(base) ?? 0) : 0,
    parentGameId ? (refs.votesById.get(parentGameId) ?? 0) : 0,
  );
}

export interface GameRecord {
  row: {
    id: number;
    name: string;
    slug: string;
    summary: string | null;
    firstReleaseDate: Date | null;
    releaseDecade: number | null;
    coverImageId: string | null;
    gameType: number | null;
    parentGameId: number | null;
    versionParentId: number | null;
    hypes: number;
    totalRating: number | null;
    totalRatingCount: number;
    timeToBeatSec: number | null;
    developerName: string | null;
    keywords: string[];
    contentDescriptors: string[];
    esrbAdultsOnly: boolean;
    status: Classification['status'];
    statusReason: string | null;
    isDrawable: boolean;
    igdbUpdatedAt: Date | null;
  };
  platformIds: number[];
  genreIds: number[];
  themeIds: number[];
  companies: { id: number; name: string; slug: string; role: 'developer' | 'publisher' }[];
  franchises: { id: number; name: string; slug: string }[];
  collections: { id: number; name: string; slug: string }[];
  /** Remakes, remasters et portages de ce jeu (il en est l'original). */
  versions: { childId: number; kind: 'remake' | 'remaster' | 'port' }[];
}

const slugify = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const fromUnix = (s: number | undefined) => (s === undefined ? null : new Date(s * 1000));

/** Transforme un jeu IGDB en ligne `games` + liaisons, et le classe (inclus, exclu, quarantaine). */
export function normalizeGame(
  g: IgdbGame,
  refs: ReferenceData,
  timeToBeatSec: number | null,
  now = new Date(),
): GameRecord {
  const firstReleaseDate = fromUnix(g.first_release_date);
  const platformIds = (g.platforms ?? []).filter((id) => refs.knownPlatformIds.has(id));
  const genreIds = (g.genres ?? []).filter((id) => refs.knownGenreIds.has(id));
  const themeIds = (g.themes ?? []).filter((id) => refs.themeSlugById.has(id));
  const keywords = (g.keywords ?? []).map((k) => k.name).filter(Boolean);
  const ageRatings = g.age_ratings ?? [];
  const esrbAdultsOnly = ageRatings.some(
    (r) => r.organization?.name === 'ESRB' && r.rating_category?.rating === 'AO',
  );
  const contentDescriptors = [
    ...new Set(
      ageRatings.flatMap((r) => (r.rating_content_descriptions ?? []).map((d) => d.description)),
    ),
  ].filter(Boolean);
  const totalRatingCount = g.total_rating_count ?? 0;

  const classification = classifyGame(
    {
      name: g.name,
      gameType: g.game_type ?? null,
      firstReleaseDate,
      hasCover: Boolean(g.cover?.image_id),
      hasOfficialPlatform: platformIds.some((id) => refs.officialPlatformIds.has(id)),
      themeSlugs: themeIds.map((id) => refs.themeSlugById.get(id) as string),
      keywords,
      esrbAdultsOnly,
      contentDescriptors,
      votes: totalRatingCount,
      isBlocked: refs.blockedIds.has(g.id),
      moderation: refs.moderation.get(g.id) ?? null,
      baseVotes: baseVotesOf(g.name, g.parent_game, refs),
    },
    now,
  );

  const developer = g.involved_companies?.find((c) => c.developer && c.company?.name);
  const companies = new Map<string, GameRecord['companies'][number]>();
  for (const ic of g.involved_companies ?? []) {
    if (!ic.company?.name) continue;
    const base = {
      id: ic.company.id,
      name: ic.company.name,
      slug: ic.company.slug ?? slugify(ic.company.name),
    };
    if (ic.developer) companies.set(`${base.id}-developer`, { ...base, role: 'developer' });
    if (ic.publisher) companies.set(`${base.id}-publisher`, { ...base, role: 'publisher' });
  }
  const franchises = new Map<number, GameRecord['franchises'][number]>();
  for (const f of [g.franchise, ...(g.franchises ?? [])]) {
    if (f?.name) franchises.set(f.id, { id: f.id, name: f.name, slug: f.slug ?? slugify(f.name) });
  }

  const collections = new Map<number, GameRecord['collections'][number]>();
  for (const c of g.collections ?? []) {
    if (c?.name) collections.set(c.id, { id: c.id, name: c.name, slug: c.slug ?? slugify(c.name) });
  }
  const versions = new Map<string, GameRecord['versions'][number]>();
  for (const [kind, ids] of [
    ['remake', g.remakes],
    ['remaster', g.remasters],
    ['port', g.ports],
  ] as const) {
    for (const childId of ids ?? []) {
      if (childId !== g.id) versions.set(`${kind}-${childId}`, { childId, kind });
    }
  }

  return {
    row: {
      id: g.id,
      name: g.name,
      slug: g.slug,
      summary: g.summary ?? null,
      firstReleaseDate,
      releaseDecade: firstReleaseDate ? releaseDecade(firstReleaseDate) : null,
      coverImageId: g.cover?.image_id ?? null,
      gameType: g.game_type ?? null,
      parentGameId: g.parent_game ?? null,
      versionParentId: g.version_parent ?? null,
      hypes: g.hypes ?? 0,
      totalRating: g.total_rating ?? null,
      totalRatingCount,
      timeToBeatSec: timeToBeatSec && timeToBeatSec > 0 ? Math.round(timeToBeatSec) : null,
      developerName: developer?.company?.name ?? null,
      keywords,
      contentDescriptors,
      esrbAdultsOnly,
      status: classification.status,
      statusReason: classification.reason,
      isDrawable: classification.status === 'eligible',
      igdbUpdatedAt: fromUnix(g.updated_at),
    },
    platformIds,
    genreIds,
    themeIds,
    companies: [...companies.values()],
    franchises: [...franchises.values()],
    collections: [...collections.values()],
    versions: [...versions.values()],
  };
}

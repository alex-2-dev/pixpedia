import { eq, sql } from 'drizzle-orm';
import { cards, gameVersions, rarityOverrides, series, type Db } from '@pixpedia/db';
import {
  DEFAULT_RARITY_PARAMS,
  RARITY_KEYS,
  assignRarities,
  buildStatsPopulation,
  catalogueMean,
  computeStats,
  familyFromGenres,
  resolveEditions,
  type EditionEdge,
  type Popularity,
  type Rarity,
  type SetType,
} from '@pixpedia/shared';
import { rebuildDrawPool, rebuildShopPacks, type PoolSummary } from './pool';
import { rebuildSets, type SetsSummary } from './sets';
import type { SeriesSummary } from './report';

interface NodeRow extends Record<string, unknown> {
  id: number;
  first_release_date: string | null;
  eligible: boolean;
  merge_override: boolean;
  total_rating: number | null;
  total_rating_count: number;
  time_to_beat_sec: number | null;
  has_summary: boolean;
  pop_played: number | null;
  pop_want_to_play: number | null;
  pop_visits: number | null;
  pop_playing: number | null;
  genre_slugs: string[];
}

const CHUNK = 1000;

/** Règle des jeux récents (spec §3.3, v1.10) : sortis il y a moins d'un an. */
export const RECENT_GAME_RULE = { windowMonths: 12, minAgeMonths: 6, minVotes: 10 } as const;

/** Un jeu récent n'entre dans les packs qu'à 6 mois et 10 notes. */
export function isRecentBlocked(release: Date | null, votes: number, now: Date): boolean {
  if (!release) return false;
  const months = (now.getTime() - release.getTime()) / (30.44 * 86_400_000);
  if (months >= RECENT_GAME_RULE.windowMonths) return false;
  return months < RECENT_GAME_RULE.minAgeMonths || votes < RECENT_GAME_RULE.minVotes;
}

const add = (a: number | null, b: number | null) =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

/**
 * Calcule une série (spec §5.2 v2, §3.3 bis, §26.4) : familles d'éditions (une carte par
 * original, votes et popularité de toutes les versions additionnés), jeux connus, rareté par
 * année et stats (percentiles). Refuse de toucher une série déjà publiée.
 */
export async function printSeries(
  db: Db,
  code: string,
  log: (m: string) => void,
  opts: { shopMinCards?: Record<SetType, number>; now?: Date } = {},
): Promise<SeriesSummary> {
  const now = opts.now ?? new Date();
  const [existing] = await db.select().from(series).where(eq(series.code, code));
  if (existing?.releasedAt) {
    throw new Error(
      `La série ${code} est publiée depuis le ${existing.releasedAt.toISOString()} : elle est figée.`,
    );
  }

  // Jeux éligibles, portages (éditions) et originaux de versions, hors contenus exclus.
  const { rows } = await db.execute<NodeRow>(sql`
    select g.id, g.first_release_date, g.status = 'eligible' as eligible, g.merge_override,
           g.total_rating, g.total_rating_count, g.time_to_beat_sec,
           coalesce(g.summary, '') <> '' as has_summary,
           g.pop_played, g.pop_want_to_play, g.pop_visits, g.pop_playing,
           coalesce(array_agg(ge.slug) filter (where ge.slug is not null), '{}') as genre_slugs
    from games g
    left join game_genres gg on gg.game_id = g.id
    left join genres ge on ge.id = gg.genre_id
    where (g.status = 'eligible' and g.first_release_date is not null)
       or g.status_reason = 'edition:port'
       or ((g.id in (select parent_id from game_versions)
            or g.id in (select version_parent_id from games where status = 'eligible'))
           and g.status <> 'quarantine' and coalesce(g.status_reason, '') not like 'content:%')
    group by g.id
  `);
  // Éditions commerciales (Deluxe, Gold, GOTY…) : `version_parent` IGDB, rattachées à leur jeu.
  const { rows: versionEdges } = await db.execute<{ parent_id: number; child_id: number }>(sql`
    select version_parent_id as parent_id, id as child_id from games
    where version_parent_id is not null and status = 'eligible'
  `);
  const edges = [
    ...(await db.select().from(gameVersions)),
    ...versionEdges.map((e) => ({ parentId: e.parent_id, childId: e.child_id, kind: 'version' })),
  ];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const yearOf = (r: NodeRow) =>
    r.first_release_date ? new Date(r.first_release_date).getUTCFullYear() : null;
  const { rootOf, kindOf } = resolveEditions(
    rows.map((r) => ({
      id: r.id,
      year: yearOf(r),
      eligible: r.eligible,
      keepSeparate: r.merge_override,
    })),
    edges.map((e) => ({
      parentId: e.parentId,
      childId: e.childId,
      kind: e.kind as EditionEdge['kind'],
    })),
  );

  // Une entrée par famille : votes et popularité additionnés, note pondérée par les votes.
  const families = new Map<
    number,
    { votes: number; ratingSum: number; ratedVotes: number; ttb: number | null; pop: Popularity }
  >();
  for (const [memberId, rootId] of rootOf) {
    const m = byId.get(memberId)!;
    let f = families.get(rootId);
    if (!f) {
      f = {
        votes: 0,
        ratingSum: 0,
        ratedVotes: 0,
        ttb: null,
        pop: { played: null, wantToPlay: null, visits: null, playing: null },
      };
      families.set(rootId, f);
    }
    f.votes += m.total_rating_count;
    if (m.total_rating !== null && m.total_rating_count > 0) {
      f.ratingSum += m.total_rating * m.total_rating_count;
      f.ratedVotes += m.total_rating_count;
    }
    if (memberId === rootId || f.ttb === null) f.ttb = m.time_to_beat_sec ?? f.ttb;
    f.pop.played = add(f.pop.played, m.pop_played);
    f.pop.wantToPlay = add(f.pop.wantToPlay, m.pop_want_to_play);
    f.pop.visits = add(f.pop.visits, m.pop_visits);
    f.pop.playing = add(f.pop.playing, m.pop_playing);
  }
  const roots = [...families.keys()].map((id) => {
    const r = byId.get(id)!;
    const f = families.get(id)!;
    return {
      row: r,
      year: yearOf(r) ?? 0,
      rating: f.ratedVotes > 0 ? f.ratingSum / f.ratedVotes : null,
      votes: f.votes,
      ttb: f.ttb,
      pop: f.pop,
    };
  });

  const recent = roots
    .filter((r) =>
      isRecentBlocked(
        r.row.first_release_date ? new Date(r.row.first_release_date) : null,
        r.votes,
        now,
      ),
    )
    .map((r) => r.row.id);
  const recentIds = new Set(recent);

  const overrides = new Map(
    (await db.select().from(rarityOverrides)).map((o) => [o.gameId, o.minRarity as Rarity]),
  );
  const params = DEFAULT_RARITY_PARAMS;
  const rarities = assignRarities(
    roots.map((r) => ({
      id: r.row.id,
      year: r.year,
      rating: r.rating,
      votes: r.votes,
      popularity: r.pop,
      hasSummary: r.row.has_summary,
      provisional: recentIds.has(r.row.id),
    })),
    params,
    overrides,
  );
  const statsInputs = roots.map((r) => ({
    rating: r.rating,
    votes: r.votes,
    timeToBeatSec: r.ttb,
  }));
  const population = buildStatsPopulation(statsInputs);

  const newCards = roots
    .map((r, i) => {
      const { rarity, score } = rarities.get(r.row.id)!;
      return {
        gameId: r.row.id,
        rarity,
        scoreAtPrint: score,
        family: familyFromGenres(r.row.genre_slugs),
        ...computeStats(statsInputs[i]!, population),
      };
    })
    .sort((a, b) => a.gameId - b.gameId)
    .map((c, i) => ({ ...c, number: i + 1 }));
  const known = roots.filter((r) => rarities.get(r.row.id)!.isKnown).length;

  let pools: PoolSummary[] = [];
  let shopPacks = 0;
  let sets = {} as SetsSummary;
  await db.transaction(async (tx) => {
    const [s] = existing
      ? await tx
          .update(series)
          .set({ rarityParams: params })
          .where(eq(series.id, existing.id))
          .returning()
      : await tx
          .insert(series)
          .values({ code, name: `Série ${code} (brouillon)`, rarityParams: params })
          .returning();
    const seriesId = s!.id;

    // Série brouillon : les cartes sont mises à jour sur place (id stables, exemplaires des
    // joueurs conservés). Pool et sets pointent sur ces cartes : on les vide puis on les
    // reconstruit dans la même transaction.
    await tx.execute(
      sql`delete from draw_pool where card_id in (select id from cards where series_id = ${seriesId})`,
    );
    await tx.execute(
      sql`delete from set_cards where set_id in (select id from sets where series_id = ${seriesId})`,
    );
    for (let i = 0; i < newCards.length; i += CHUNK) {
      await tx
        .insert(cards)
        .values(newCards.slice(i, i + CHUNK).map((c) => ({ ...c, seriesId })))
        .onConflictDoUpdate({
          target: [cards.seriesId, cards.gameId],
          set: {
            number: sql`excluded.number`,
            rarity: sql`excluded.rarity`,
            scoreAtPrint: sql`excluded.score_at_print`,
            atk: sql`excluded.atk`,
            def: sql`excluded.def`,
            hp: sql`excluded.hp`,
            spd: sql`excluded.spd`,
            family: sql`excluded.family`,
          },
        });
    }
    // Un jeu sorti du catalogue perd sa carte, sauf si un joueur la possède (spec §3.4) :
    // elle reste alors dans les classeurs, hors du tirage.
    // Gardée aussi si une annonce Hall of Fame la cite ; sa revue de modération (Boss et
    // plus) n'a plus d'objet et part avec elle (l'historique reste dans moderation_log).
    await tx.execute(sql`
      create temp table tmp_removed_cards on commit drop as
      select c.id from cards c
      where c.series_id = ${seriesId}
        and not (c.game_id = any(${sql.param(newCards.map((n) => n.gameId))}::int[]))
        and not exists (select 1 from user_cards uc where uc.card_id = c.id)
        and not exists (select 1 from drop_events d where d.card_id = c.id)
        -- Carte d'un set de saison : il reste tel qu'il a été créé.
        and not exists (select 1 from season_cards sc where sc.card_id = c.id)
    `);
    await tx.execute(
      sql`delete from card_reviews where card_id in (select id from tmp_removed_cards)`,
    );
    await tx.execute(sql`delete from cards where id in (select id from tmp_removed_cards)`);

    // La cote affichée suit le dernier calcul, sans effet sur les raretés figées.
    for (let i = 0; i < newCards.length; i += CHUNK) {
      const chunk = newCards.slice(i, i + CHUNK);
      await tx.execute(sql`
        update games g set prestige_score = u.score
        from unnest(${sql.param(chunk.map((c) => c.gameId))}::int[], ${sql.param(chunk.map((c) => c.scoreAtPrint))}::real[]) as u(id, score)
        where g.id = u.id
      `);
    }

    // Familles d'éditions, jeux connus, popularité, et jeux récents retirés des packs.
    await tx.execute(sql`
      update games set is_known = false, popularity_rank = null, edition_parent_id = null,
        edition_kind = null, display_cover_game_id = null
      where is_known or edition_parent_id is not null or edition_kind is not null
         or popularity_rank is not null or display_cover_game_id is not null
    `);
    const members = [...rootOf.entries()];
    for (let i = 0; i < members.length; i += CHUNK) {
      const chunk = members.slice(i, i + CHUNK);
      const res = chunk.map(([, root]) => rarities.get(root)!);
      await tx.execute(sql`
        update games g set
          edition_parent_id = nullif(u.root, u.id),
          edition_kind = u.kind,
          is_known = u.id = u.root and u.known,
          popularity_rank = case when u.id = u.root then u.rank end
        from unnest(
          ${sql.param(chunk.map(([id]) => id))}::int[],
          ${sql.param(chunk.map(([, root]) => root))}::int[],
          ${sql.param(chunk.map(([id]) => kindOf.get(id)!))}::text[],
          ${sql.param(res.map((r) => r.isKnown))}::boolean[],
          ${sql.param(res.map((r) => r.popularityRank))}::real[]
        ) as u(id, root, kind, known, rank)
        where g.id = u.id
      `);
    }
    await tx.execute(sql`
      update games set is_drawable = (status = 'eligible' and not (id = any(${sql.param(recent)}::int[])))
      where status = 'eligible' or is_drawable
    `);

    // Jaquette de la carte : le remake ou remaster le plus récent qui en a une (pas les
    // portages, qui reprennent presque toujours la jaquette d'origine).
    await tx.execute(sql`
      update games r set display_cover_game_id = latest.id
      from (
        select distinct on (e.edition_parent_id) e.edition_parent_id as root, e.id
        from games e
        where e.edition_parent_id is not null and e.edition_kind in ('remake', 'remaster')
          and e.cover_image_id is not null
        -- Même date (édition collector sortie le même jour) : la plus votée.
        order by e.edition_parent_id, e.first_release_date desc nulls last,
                 e.total_rating_count desc, e.id
      ) latest
      where r.id = latest.root
    `);

    sets = await rebuildSets(tx, seriesId);
    pools = await rebuildDrawPool(tx, seriesId);
    shopPacks = await rebuildShopPacks(tx, seriesId, opts.shopMinCards);
  });

  const distribution = Object.fromEntries(RARITY_KEYS.map((k) => [k, 0])) as Record<Rarity, number>;
  for (const c of newCards) distribution[c.rarity]++;
  const rated = roots.filter((r) => r.rating !== null);
  log(
    `Série ${code} : ${newCards.length} cartes calculées, ${known} jeux connus, ${rootOf.size - families.size} éditions regroupées, ${recent.length} jeux récents en attente.`,
  );
  return {
    code,
    cards: newCards.length,
    catalogueMean: catalogueMean(rated.map((r) => r.rating as number)),
    distribution,
    pools,
    shopPacks,
    sets,
  };
}

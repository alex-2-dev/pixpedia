import { desc, sql } from 'drizzle-orm';
import type { FactionCandidate, SetCandidate } from '@pixpedia/shared';
import type { Db } from './client';
import { series } from './schema';

type Executor = Pick<Db, 'execute' | 'select'>;

/**
 * Candidats d'un set de saison (§26.3) : jeux connus et tirables de la série en cours, hors DLC
 * et éditions. Partagé par `pnpm worker:season create` et le planificateur du back-office.
 */
export async function loadSetCandidates(db: Executor): Promise<SetCandidate[]> {
  const latest = await latestSeriesId(db);
  const { rows } = await db.execute<{
    card_id: number;
    year: number;
    score: number;
    franchise_id: number | null;
  }>(sql`
    select c.id as card_id, extract(year from g.first_release_date)::int as year, c.score_at_print as score,
      (select min(gf.franchise_id) from game_franchises gf where gf.game_id = g.id) as franchise_id
    from cards c join games g on g.id = c.game_id
    where c.series_id = ${latest} and g.status = 'eligible' and g.is_known and g.is_drawable
      and g.edition_parent_id is null and coalesce(g.game_type, 0) not in (1, 2, 4)
  `);
  return rows.map((r) => ({
    cardId: r.card_id,
    year: r.year,
    score: r.score,
    franchiseId: r.franchise_id,
  }));
}

/** Mêmes candidats, avec les familles de plateformes du jeu (set par faction). */
export async function loadFactionCandidates(db: Executor): Promise<FactionCandidate[]> {
  const latest = await latestSeriesId(db);
  const { rows } = await db.execute<{
    card_id: number;
    score: number;
    families: string[] | null;
  }>(sql`
    select c.id as card_id, c.score_at_print as score,
      (select array_agg(distinct p.family) from game_platforms gp join platforms p on p.id = gp.platform_id
        where gp.game_id = g.id and p.family is not null) as families
    from cards c join games g on g.id = c.game_id
    where c.series_id = ${latest} and g.status = 'eligible' and g.is_known and g.is_drawable
      and g.edition_parent_id is null and coalesce(g.game_type, 0) not in (1, 2, 4)
  `);
  return rows.map((r) => ({ cardId: r.card_id, score: r.score, families: r.families ?? [] }));
}

/** Carte de la série en cours pour chaque jeu (import d'une saison exportée). */
export async function cardsForGames(db: Executor, gameIds: number[]): Promise<Map<number, number>> {
  if (!gameIds.length) return new Map();
  const latest = await latestSeriesId(db);
  const { rows } = await db.execute<{ game_id: number; card_id: number }>(sql`
    select game_id, id as card_id from cards
    where series_id = ${latest} and game_id in (${sql.join(
      gameIds.map((id) => sql`${id}`),
      sql`, `,
    )})
  `);
  return new Map(rows.map((r) => [r.game_id, r.card_id]));
}

async function latestSeriesId(db: Executor): Promise<number> {
  const [latest] = await db
    .select({ id: series.id })
    .from(series)
    .orderBy(desc(series.id))
    .limit(1);
  if (!latest) throw new Error('Aucune série : lancer « series » d’abord.');
  return latest.id;
}

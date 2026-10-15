import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import type { IgdbClient } from './igdb/client';

/**
 * Popularité IGDB (spec §26.4, décision du 15/10/2026) : vues de la page, « veulent y jouer »,
 * « y jouent », « y ont joué ». Valeurs relatives (part du total), seul l'ordre compte. Sert au
 * critère « jeu connu » et à la notoriété dans la rareté. Rafraîchie chaque semaine.
 */
export const POPULARITY_TYPES = { visits: 1, wantToPlay: 2, playing: 3, played: 4 } as const;
type Kind = keyof typeof POPULARITY_TYPES;
const KIND_BY_TYPE = new Map<number, Kind>(
  Object.entries(POPULARITY_TYPES).map(([k, id]) => [id, k as Kind]),
);

export interface PopularityPrimitive {
  id: number;
  game_id: number;
  popularity_type: number;
  value: number;
}

export type Popularity = Record<Kind, number | null>;

const PAGE_SIZE = 500;

/** Regroupe les valeurs par jeu ; une valeur répétée garde la plus haute. */
export function aggregatePopularity(rows: readonly PopularityPrimitive[]): Map<number, Popularity> {
  const byGame = new Map<number, Popularity>();
  for (const r of rows) {
    const kind = KIND_BY_TYPE.get(r.popularity_type);
    if (!kind || !Number.isFinite(r.value)) continue;
    let p = byGame.get(r.game_id);
    if (!p) {
      p = { visits: null, wantToPlay: null, playing: null, played: null };
      byGame.set(r.game_id, p);
    }
    p[kind] = Math.max(p[kind] ?? 0, r.value);
  }
  return byGame;
}

export async function fetchPopularity(
  igdb: IgdbClient,
  log: (m: string) => void,
): Promise<Map<number, Popularity>> {
  const types = Object.values(POPULARITY_TYPES).join(',');
  const rows: PopularityPrimitive[] = [];
  let afterId = 0;
  for (;;) {
    const page = await igdb.query<PopularityPrimitive>(
      'popularity_primitives',
      `fields game_id,popularity_type,value; where popularity_type = (${types}) & id > ${afterId}; sort id asc; limit ${PAGE_SIZE};`,
    );
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    afterId = page.at(-1)!.id;
    if (rows.length % 50_000 < PAGE_SIZE) log(`  … ${rows.length} valeurs de popularité`);
  }
  return aggregatePopularity(rows);
}

/**
 * Remplace la popularité de tous les jeux en une transaction : un jeu absent de la réponse
 * repasse à vide (aucune donnée), jamais à une ancienne valeur.
 */
export async function savePopularity(
  db: Db,
  byGame: ReadonlyMap<number, Popularity>,
  now = new Date(),
): Promise<number> {
  const entries = [...byGame.entries()];
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      update games set pop_visits = null, pop_want_to_play = null, pop_playing = null,
        pop_played = null, popularity_at = ${now}
    `);
    let updated = 0;
    for (let i = 0; i < entries.length; i += 5000) {
      const chunk = entries.slice(i, i + 5000);
      const col = (k: Kind) => `{${chunk.map(([, p]) => p[k] ?? 'NULL').join(',')}}`;
      const res = await tx.execute(sql`
        update games g set pop_visits = v.visits, pop_want_to_play = v.want,
          pop_playing = v.playing, pop_played = v.played
        from unnest(
          ${`{${chunk.map(([id]) => id).join(',')}}`}::int[],
          ${col('visits')}::real[], ${col('wantToPlay')}::real[],
          ${col('playing')}::real[], ${col('played')}::real[]
        ) as v(id, visits, want, playing, played)
        where g.id = v.id
      `);
      updated += res.rowCount ?? 0;
    }
    return updated;
  });
}

export async function refreshPopularity(
  db: Db,
  igdb: IgdbClient,
  log: (m: string) => void,
): Promise<{ games: number; withData: number }> {
  log('Popularité IGDB : téléchargement…');
  const byGame = await fetchPopularity(igdb, log);
  const updated = await savePopularity(db, byGame);
  log(`Popularité IGDB : ${byGame.size} jeux avec des données, ${updated} dans le catalogue.`);
  return { games: byGame.size, withData: updated };
}

/** Plus vieille que 6 jours (ou jamais calculée) : à rafraîchir après la sync de la nuit. */
export async function popularityIsStale(db: Db, now = new Date()): Promise<boolean> {
  const { rows } = await db.execute<{ at: string | null }>(
    sql`select max(popularity_at) as at from games`,
  );
  const at = rows[0]?.at;
  return !at || now.getTime() - new Date(at).getTime() > 6 * 86_400_000;
}

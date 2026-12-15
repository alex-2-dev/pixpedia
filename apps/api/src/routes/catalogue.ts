import { sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import {
  decodeList,
  parseSampleRarities,
  sampleSlots,
  sortDir,
  type Rarity,
} from '@pixpedia/shared';
import { loadCardViews, loadSeasonVersions } from '../cards';
import { sendInvalid } from '../errors';
import { nameMatches } from '../games';

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(40),
});

/**
 * Catalogue : toutes les cartes de la série en cours (jeux éligibles), recherche tolérante,
 * filtre de rareté, tri. `discovered` dit si le joueur connecté possède ou a possédé la carte :
 * sans découverte, le front n'affiche que le dos standard (spec §24.4).
 */
export const catalogueRoutes: FastifyPluginAsync<{
  db: Db;
  randomInt?: (max: number) => number;
}> = async (app, { db, randomInt = cryptoRandomInt }) => {
  /**
   * Échantillon public pour la page d'accueil (15/12) : `?rarities=starter,bonus,…` (6 au plus),
   * une carte au hasard par rareté demandée, prise dans le pool du pack standard (`draw_pool`) :
   * des cartes que ce pack peut vraiment tirer, lues par clé primaire. Un jeu non éligible est
   * sauté (une carte de moins). Rien n'est enregistré.
   */
  app.get(
    '/catalogue/sample',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const wanted = parseSampleRarities((req.query as { rarities?: unknown }).rarities);
      if (!wanted) return reply.code(400).send({ error: 'invalid_rarities' });
      const { rows: counts } = await db.execute<{ rarity: Rarity; n: number }>(sql`
        select dpc.rarity, dpc.n from draw_pool_counts dpc
        join pack_types pt on pt.id = dpc.pack_type_id
        where pt.code = 'standard'
      `);
      const slots = sampleSlots(
        wanted,
        Object.fromEntries(counts.map((c) => [c.rarity, c.n])),
        randomInt,
      );
      if (!slots.length) return { cards: [] };
      const pairs = sql.join(
        slots.map((x) => sql`(${x.rarity}, ${x.idx}::int)`),
        sql`, `,
      );
      const { rows } = await db.execute<{ rarity: Rarity; idx: number; card_id: number }>(sql`
        select dp.rarity, dp.idx, dp.card_id from draw_pool dp
        join pack_types pt on pt.id = dp.pack_type_id
        join cards c on c.id = dp.card_id
        join games g on g.id = c.game_id
        -- Comme le vrai tirage : la modération (quarantaine, exclusion) agit sans attendre le pool.
        where pt.code = 'standard' and g.status = 'eligible' and (dp.rarity, dp.idx) in (${pairs})
      `);
      const byKey = new Map(rows.map((r) => [`${r.rarity}:${r.idx}`, r.card_id]));
      const ids = slots
        .map((x) => byKey.get(`${x.rarity}:${x.idx}`))
        .filter((id): id is number => id !== undefined);
      const views = await loadCardViews(db, ids);
      return {
        cards: ids
          .map((id) => views.get(id))
          .filter((v) => v !== undefined)
          .map((v) => ({ ...v, discovered: false })),
      };
    },
  );

  app.get('/catalogue', async (req, reply) => {
    const parsed = pageSchema.safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const { page, pageSize } = parsed.data;
    const f = decodeList('catalogue', new URL(req.url, 'http://local').searchParams);
    const userId = req.user?.id ?? 0;

    const sort = f.sort ?? 'name';
    const d = sortDir(sort, f.dir) === 'asc' ? sql`asc` : sql`desc`;
    const order = {
      name: sql`lower(g.name) ${d}, c.id`,
      rarity: sql`array_position(array['starter','bonus','combo','boss','final','hof'], c.rarity) ${d}, lower(g.name)`,
      year: sql`g.first_release_date ${d} nulls last, lower(g.name)`,
    }[sort];
    const search = f.q && f.q.length >= 2 ? sql`and ${nameMatches(sql`g.name`, f.q)}` : sql``;
    const rarity = f.rarity ? sql`and c.rarity in ${f.rarity}` : sql``;

    const { rows } = await db.execute<{
      card_id: number;
      discovered: boolean;
      matching: number;
    }>(sql`
      select c.id as card_id,
             exists (select 1 from user_cards uc where uc.user_id = ${userId} and uc.card_id = c.id
                       and uc.season_id is null)
               as discovered,
             count(*) over ()::int as matching
      from cards c
      join games g on g.id = c.game_id
      where c.series_id = (select id from series order by id desc limit 1)
        and g.status = 'eligible' and g.edition_parent_id is null ${search} ${rarity}
      order by ${order}
      limit ${pageSize} offset ${(page - 1) * pageSize}
    `);
    const views = await loadCardViews(
      db,
      rows.map((r) => r.card_id),
    );
    // « Aussi dans le set PRESS START en rareté Combo » : version Saison de la saison en cours.
    const seasons = await loadSeasonVersions(
      db,
      rows.map((r) => r.card_id),
    );
    return {
      page,
      pageSize,
      total: rows[0]?.matching ?? 0,
      cards: rows.map((r) => {
        const v = seasons.get(r.card_id)?.find((x) => x.current);
        return {
          ...views.get(r.card_id)!,
          discovered: r.discovered,
          alsoInSeason: v ? { code: v.code, name: v.name, rarity: v.rarity } : null,
        };
      }),
    };
  });
};

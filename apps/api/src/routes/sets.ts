import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import {
  SET_TYPE_KEYS,
  decodeList,
  setCardsQuerySchema,
  setSearchQuerySchema,
  setsQuerySchema,
  sortDir,
} from '@pixpedia/shared';
import { applyLooks, loadCardViews } from '../cards';
import { sendInvalid } from '../errors';
import { nameMatches } from '../games';
import { economyRules } from '../services/economy';
import { trackMissionsNow } from '../services/missions';
import { loadOwnedEditions } from '../services/owned-editions';

const setParams = z.object({ type: z.enum(SET_TYPE_KEYS), key: z.string().min(1).max(200) });

/** Série la plus récente : c'est elle que les sets et le tirage utilisent. */
const CURRENT_SERIES = sql`(select id from series order by id desc limit 1)`;

/**
 * Cartes distinctes possédées par le joueur, par set. On part de ses cartes (quelques
 * centaines) et non des sets : un set comme « PC » contient plus de 100 000 cartes.
 */
const ownedCounts = (userId: number) => sql`
  select sc.set_id, count(distinct sc.card_id)::int as n
  from user_cards uc join set_cards sc on sc.card_id = uc.card_id
  where uc.user_id = ${userId} and uc.season_id is null
  group by sc.set_id
`;

export const setsRoutes: FastifyPluginAsync<{
  db: Db;
  settings?: Settings;
  now?: () => Date;
}> = async (app, { db, settings, now = () => new Date() }) => {
  app.get('/sets', async (req, reply) => {
    const parsed = setsQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const q = parsed.data;
    const userId = req.user?.id ?? 0;

    // Sens naturel de chaque tri (sortDir), inversé si le joueur le demande.
    const d = sortDir(q.sort, q.dir) === 'asc' ? sql`asc` : sql`desc`;
    const order = {
      progress: sql`coalesce(oc.n, 0)::float / s.total ${d}, coalesce(oc.n, 0) ${d}, s.total desc, s.name`,
      size: sql`s.total ${d}, s.name`,
      name: sql`lower(s.name) ${d}`,
    }[q.sort];
    const search = q.search ? sql`and ${nameMatches(sql`s.name`, q.search)}` : sql``;

    const { rows } = await db.execute<{
      type: string;
      key: string;
      name: string;
      total: number;
      owned: number;
      matching: number;
    }>(sql`
      with oc as (${ownedCounts(userId)})
      select s.type, s.key, s.name, s.total, coalesce(oc.n, 0)::int as owned,
             count(*) over ()::int as matching
      from sets s left join oc on oc.set_id = s.id
      where s.series_id = ${CURRENT_SERIES} and s.type = ${q.type} ${search}
      order by ${order}
      limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}
    `);
    return {
      page: q.page,
      pageSize: q.pageSize,
      total: rows[0]?.matching ?? 0,
      sets: rows.map(({ matching: _m, ...s }) => s),
    };
  });

  /** Résumé par type : nombre de sets, commencés et complétés par le joueur. */
  app.get('/sets/summary', async (req) => {
    const userId = req.user?.id ?? 0;
    const { rows } = await db.execute<{
      type: string;
      sets: number;
      started: number;
      completed: number;
    }>(sql`
      with oc as (${ownedCounts(userId)})
      select s.type, count(*)::int as sets,
             count(oc.n)::int as started,
             count(*) filter (where oc.n = s.total)::int as completed
      from sets s left join oc on oc.set_id = s.id
      where s.series_id = ${CURRENT_SERIES}
      group by s.type
    `);
    return { types: rows };
  });

  /**
   * « Dans quels sets est ce jeu ? » : cartes de la série dont le nom contient la recherche
   * (sans accents ni casse, dès 2 caractères), chacune avec ses sets.
   */
  app.get('/sets/search', async (req, reply) => {
    const parsed = setSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const { rows } = await db.execute<{
      card_id: number;
      name: string;
      year: string | null;
      rarity: string;
      sets: { type: string; key: string; name: string }[];
    }>(sql`
      select c.id as card_id, g.name, extract(year from g.first_release_date)::text as year, c.rarity,
             coalesce(jsonb_agg(jsonb_build_object('type', s.type, 'key', s.key, 'name', s.name)
               order by s.type, s.name) filter (where s.id is not null), '[]') as sets
      from cards c
      join games g on g.id = c.game_id
      left join set_cards sc on sc.card_id = c.id
      left join sets s on s.id = sc.set_id
      where c.series_id = ${CURRENT_SERIES} and g.status = 'eligible'
        and ${nameMatches(sql`g.name`, parsed.data.q)}
      group by c.id, g.name, g.first_release_date, c.rarity, g.total_rating_count
      order by (px_unaccent(lower(g.name)) like px_unaccent(lower(${parsed.data.q})) || '%') desc,
               g.total_rating_count desc nulls last, lower(g.name)
      limit 20
    `);
    return {
      results: rows.map((r) => ({
        cardId: r.card_id,
        name: r.name,
        year: r.year ? Number(r.year) : null,
        rarity: r.rarity,
        sets: r.sets,
      })),
    };
  });

  app.get('/sets/:type/:key', async (req, reply) => {
    const params = setParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    // Mission « découverte » : regarder un set.
    if (req.user && settings) {
      await trackMissionsNow(
        db,
        req.user.id,
        [{ type: 'set_viewed' }],
        await economyRules(settings, db, now()),
        now(),
      );
    }
    const query = setCardsQuerySchema.safeParse(req.query);
    if (!query.success) return sendInvalid(reply, query.error);
    const { type, key } = params.data;
    const q = query.data;
    const userId = req.user?.id ?? 0;

    const { rows: found } = await db.execute<{ id: number; name: string; total: number }>(sql`
      select id, name, total from sets
      where series_id = ${CURRENT_SERIES} and type = ${type} and key = ${key}
    `);
    const set = found[0];
    if (!set) return reply.code(404).send({ error: 'set_not_found' });

    // Recherche, tri et filtres du détail d'un set (mêmes paramètres que l'URL de la page).
    const f = decodeList('setDetail', new URL(req.url, 'http://local').searchParams);
    // Ancien paramètre `missing`, gardé pour les liens existants.
    const show = f.show ?? (q.missing === 'all' ? undefined : q.missing) ?? 'all';
    const filters = [
      { all: sql``, owned: sql`and o.card_id is not null`, missing: sql`and o.card_id is null` }[
        show
      ],
      f.rarity ? sql`and c.rarity in ${f.rarity}` : sql``,
      // Jeu retiré par la modération : visible seulement par ceux qui le possèdent.
      sql`and (g.status = 'eligible' or o.card_id is not null)`,
      f.q && f.q.length >= 2 ? sql`and ${nameMatches(sql`g.name`, f.q)}` : sql``,
    ];
    const sort = f.sort ?? 'number';
    const d = sortDir(sort, f.dir) === 'asc' ? sql`asc` : sql`desc`;
    const order = {
      number: sql`c.number ${d}`,
      rarity: sql`array_position(array['starter','bonus','combo','boss','final','hof'], c.rarity) ${d}, lower(g.name)`,
      name: sql`lower(g.name) ${d}`,
      year: sql`g.first_release_date ${d} nulls last, lower(g.name)`,
      // « Possédées d'abord » / « Manquantes d'abord », puis par numéro.
      owned: sql`(o.card_id is not null) ${d}, c.number`,
      missing: sql`(o.card_id is null) ${d}, c.number`,
    }[sort];
    const { rows } = await db.execute<{ card_id: number; owned: boolean; matching: number }>(sql`
      with o as (select distinct card_id from user_cards where user_id = ${userId} and season_id is null)
      select sc.card_id, (o.card_id is not null) as owned, count(*) over ()::int as matching
      from set_cards sc
      join cards c on c.id = sc.card_id
      join games g on g.id = c.game_id
      left join o on o.card_id = sc.card_id
      where sc.set_id = ${set.id} ${sql.join(filters, sql` `)}
      order by ${order}, c.id
      limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}
    `);
    const { rows: ownedRows } = await db.execute<{ n: number }>(sql`
      select count(distinct sc.card_id)::int as n
      from set_cards sc join user_cards uc on uc.card_id = sc.card_id and uc.user_id = ${userId}
        and uc.season_id is null
      where sc.set_id = ${set.id}
    `);
    const views = await applyLooks(
      db,
      userId,
      await loadCardViews(
        db,
        rows.map((r) => r.card_id),
      ),
    );

    const owned = await loadOwnedEditions(
      db,
      userId,
      rows.filter((r) => r.owned).map((r) => r.card_id),
    );
    return {
      type,
      key,
      name: set.name,
      total: set.total,
      owned: ownedRows[0]?.n ?? 0,
      page: q.page,
      pageSize: q.pageSize,
      matching: rows[0]?.matching ?? 0,
      // Cartes possédées : leurs éditions, pour les modes compact et complet (comme le classeur).
      cards: rows.map((r) => {
        const own = owned.get(r.card_id);
        return {
          ...views.get(r.card_id)!,
          owned: r.owned,
          discovered: r.owned,
          ...(own
            ? {
                gameId: own.gameId,
                editions: own.editions,
                copyId: own.displayedCopyId,
                preferred: own.preferred,
              }
            : {}),
        };
      }),
    };
  });
};

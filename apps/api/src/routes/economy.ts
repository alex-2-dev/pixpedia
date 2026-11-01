import { checkAchievementsLater } from '../services/achievements';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { users, wishlist, type Db, type Settings } from '@pixpedia/db';
import {
  FAVORITE_FRANCHISES,
  FIRST_WEEK_DAYS,
  igdbCoverUrl,
  isFavoriteFranchise,
  parisDaysBetween,
  type Rarity,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { applyLooks, loadCardViews } from '../cards';
import { ApiError, sendInvalid } from '../errors';
import { economyRules } from '../services/economy';
import { featureFor } from '../services/feature-access';
import {
  forgeCard,
  forgeOverview,
  forgeRandomHof,
  forgeSeasonKey,
  forgeStatus,
} from '../services/forge';
import { randomInt } from 'node:crypto';
import { listMissions, rerollMission, trackMissionsNow } from '../services/missions';
import { requireFlag } from './settings';

const cardParams = z.object({ cardId: z.coerce.number().int().positive() });
const forgeBody = z.object({ idempotencyKey: z.uuid() }).strict();
const missionParams = z.object({ id: z.coerce.number().int().positive() });
const favoriteBody = z.object({ slug: z.string().max(60) }).strict();

/** Forge et liste de souhaits (spec §26.7), derrière `FEATURE_ECONOMY`. */
export const economyRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_ECONOMY')];

  // Page Forge (01/11, `FEATURE_FORGE_PAGE`, admins d'abord) : résumé et Hall of Fame au hasard.
  const forgePage = [...guard, requireFlag(settings, 'FEATURE_FORGE_PAGE')];
  app.get('/forge', { preHandler: forgePage }, async (req) => {
    const o = await forgeOverview(db, req.user!.id, await economyRules(settings, db, now()), now());
    // Dernières forges : la carte telle que le joueur la voit (« Afficher comme »).
    const views = await applyLooks(
      db,
      req.user!.id,
      await loadCardViews(
        db,
        o.recent.map((r) => r.cardId),
      ),
    );
    return {
      ...o,
      recent: o.recent.flatMap((r) => {
        const v = views.get(r.cardId);
        return v ? [{ ...v, forgedAt: r.at }] : [];
      }),
    };
  });
  app.post(
    '/forge/hof-random',
    { preHandler: forgePage, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = forgeBody.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        const forged = await forgeRandomHof(
          db,
          req.user!.id,
          body.data.idempotencyKey,
          await economyRules(settings, db, now()),
          now(),
          randomInt,
        );
        checkAchievementsLater(db, settings, req.user!.id, now(), (e) => app.log.error(e));
        return forged;
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /** Coût et possibilité de fabriquer une carte (fiche carte). */
  app.get('/forge/:cardId', { preHandler: guard }, async (req, reply) => {
    const params = cardParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    try {
      return await forgeStatus(
        db,
        req.user!.id,
        params.data.cardId,
        await economyRules(settings, db, now()),
        now(),
      );
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  app.post(
    '/forge/:cardId',
    { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = cardParams.safeParse(req.params);
      if (!params.success) return sendInvalid(reply, params.error);
      const body = forgeBody.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        const forged = await forgeCard(
          db,
          req.user!.id,
          params.data.cardId,
          body.data.idempotencyKey,
          await economyRules(settings, db, now()),
          now(),
        );
        checkAchievementsLater(db, settings, req.user!.id, now(), (e) => app.log.error(e));
        return forged;
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /** Liste de souhaits, avec la jauge « 4 200 / 6 000 éclats » de chaque carte. */
  app.get('/wishlist', { preHandler: guard }, async (req) => {
    const rules = await economyRules(settings, db, now());
    const rows = await db
      .select({ cardId: wishlist.cardId })
      .from(wishlist)
      .where(eq(wishlist.userId, req.user!.id))
      .orderBy(asc(wishlist.createdAt));
    const views = await applyLooks(
      db,
      req.user!.id,
      await loadCardViews(
        db,
        rows.map((r) => r.cardId),
      ),
    );
    const [user] = await db
      .select({ shards: users.shards })
      .from(users)
      .where(eq(users.id, req.user!.id));
    // Coût de la forge : doublé pour une carte jamais tirée en classique (retour #17).
    const { rows: drawn } = await db.execute<{ card_id: number }>(sql`
      select distinct card_id from user_cards
      where user_id = ${req.user!.id} and not forged and season_id is null
        and card_id = any(${sql.param(rows.map((r) => r.cardId))}::int[])
    `);
    const seen = new Set(drawn.map((d) => Number(d.card_id)));
    return {
      shards: user!.shards,
      size: rules.config['forge.wishlistSize'],
      cards: rows.map((r) => {
        const view = views.get(r.cardId)!;
        const base = rules.config['forge.costs'][view.rarity as Rarity];
        const discovered = seen.has(r.cardId);
        return {
          ...view,
          discovered,
          forgeCost: discovered
            ? base
            : Math.round(
                base * rules.config['forge.undiscoveredMultiplier'][view.rarity as Rarity],
              ),
        };
      }),
    };
  });

  app.put('/wishlist/:cardId', { preHandler: guard }, async (req, reply) => {
    const params = cardParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    const rules = await economyRules(settings, db, now());
    const userId = req.user!.id;
    // Retour #17 (bêta) : toute carte du jeu, tirée ou non (`FEATURE_FORGE_ANY`) ; lot coupé :
    // seulement une carte découverte, la forge ne fabrique que celles-là.
    const { rows } = await db.execute<{ exists: boolean; discovered: boolean; count: number }>(sql`
      select exists (select 1 from cards where id = ${params.data.cardId}) as exists,
             exists (select 1 from user_cards where user_id = ${userId} and card_id = ${params.data.cardId}
                       and season_id is null) as discovered,
             (select count(*)::int from wishlist where user_id = ${userId}) as count
    `);
    if (!rows[0]!.exists) return reply.code(404).send({ error: 'card_not_found' });
    if (!rows[0]!.discovered && !(await featureFor(db, settings, userId, 'FEATURE_FORGE_ANY'))) {
      return reply.code(409).send({ error: 'forge_not_discovered' });
    }
    const inserted = await db
      .insert(wishlist)
      .values({ userId, cardId: params.data.cardId })
      .onConflictDoNothing()
      .returning();
    if (inserted.length && rows[0]!.count >= rules.config['forge.wishlistSize']) {
      await db
        .delete(wishlist)
        .where(and(eq(wishlist.userId, userId), eq(wishlist.cardId, params.data.cardId)));
      return reply.code(409).send({ error: 'wishlist_full' });
    }
    if (inserted.length) {
      await trackMissionsNow(db, userId, [{ type: 'wishlist_added' }], rules, now());
    }
    return { cardId: params.data.cardId, wished: true };
  });

  app.delete('/wishlist/:cardId', { preHandler: guard }, async (req, reply) => {
    const params = cardParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    await db
      .delete(wishlist)
      .where(and(eq(wishlist.userId, req.user!.id), eq(wishlist.cardId, params.data.cardId)));
    return { cardId: params.data.cardId, wished: false };
  });

  /** Missions du jour, de la semaine et « découverte » (7 premiers jours). */
  app.get('/missions', { preHandler: guard }, async (req) => {
    return {
      missions: await listMissions(
        db,
        req.user!.id,
        await economyRules(settings, db, now()),
        now(),
      ),
    };
  });

  app.post('/missions/:id/reroll', { preHandler: guard }, async (req, reply) => {
    const params = missionParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    try {
      const rules = await economyRules(settings, db, now());
      await rerollMission(db, req.user!.id, params.data.id, rules, now());
      return { missions: await listMissions(db, req.user!.id, rules, now()) };
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  /**
   * Accueil des nouveaux joueurs (§26.10) : les 8 franchises au choix (avec une jaquette), la
   * franchise choisie et son set (épinglé à l'accueil), le jour du compte et le cadeau en attente.
   */
  app.get('/onboarding', { preHandler: guard }, async (req) => {
    const userId = req.user!.id;
    const [user] = await db
      .select({
        createdAt: users.createdAt,
        favorite: users.favoriteFranchiseId,
        changedKey: users.favoriteChangedKey,
      })
      .from(users)
      .where(eq(users.id, userId));
    const changeKey = forgeSeasonKey(now(), await economyRules(settings, db, now()));
    const { rows } = await db.execute<{ id: number; slug: string; cover: string | null }>(sql`
      select f.id, f.slug,
        (select g.cover_image_id from game_franchises gf
           join games g on g.id = gf.game_id
          where gf.franchise_id = f.id and g.is_known
            and g.cover_image_id is not null
            and not exists (select 1 from game_moderation gm where gm.game_id = g.id and gm.cover_hidden)
          -- Un jeu de la série elle-même d'abord (pas un crossover comme Smash Bros).
          order by px_unaccent(g.name) ilike '%' || px_unaccent(t.title) || '%' desc,
                   g.popularity_rank desc nulls last
          limit 1) as cover
      from franchises f
      join unnest(
        ${sql.param(FAVORITE_FRANCHISES.map((f) => f.slug))}::text[],
        ${sql.param(FAVORITE_FRANCHISES.map((f) => f.title))}::text[]
      ) as t(slug, title) on t.slug = f.slug
    `);
    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    const day = parisDaysBetween(user!.createdAt, now());
    const { rows: gifts } = await db.execute<{ kind: string; amount: number }>(sql`
      select kind, amount from user_rewards where user_id = ${userId} and granted_at is null
    `);
    return {
      day,
      firstWeek: day < FIRST_WEEK_DAYS,
      franchises: FAVORITE_FRANCHISES.flatMap((f) => {
        const row = bySlug.get(f.slug);
        return row
          ? [{ slug: f.slug, label: f.label, coverUrl: row.cover ? igdbCoverUrl(row.cover) : null }]
          : [];
      }),
      favorite: rows.find((r) => r.id === user!.favorite)?.slug ?? null,
      // Après la 1re semaine : un changement par saison (retours du 31/10).
      canChange:
        day < FIRST_WEEK_DAYS ||
        ((await featureFor(db, settings, userId, 'FEATURE_FAVORITE_BOOST')) &&
          user!.changedKey !== changeKey),
      pendingRewards: gifts,
    };
  });

  /**
   * Franchise favorite : libre pendant les 7 premiers jours, puis une fois par saison (le
   * trimestre hors saison), retours du 31/10.
   */
  app.put('/me/favorite-franchise', { preHandler: guard }, async (req, reply) => {
    const body = favoriteBody.safeParse(req.body);
    if (!body.success || !isFavoriteFranchise(body.data.slug)) {
      return reply.code(400).send({ error: 'invalid_input' });
    }
    const [user] = await db
      .select({
        createdAt: users.createdAt,
        favorite: users.favoriteFranchiseId,
        changedKey: users.favoriteChangedKey,
      })
      .from(users)
      .where(eq(users.id, req.user!.id));
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from franchises where slug = ${body.data.slug}`,
    );
    if (!rows[0]) return reply.code(404).send({ error: 'franchise_not_found' });
    if (rows[0].id === user!.favorite) return { favorite: body.data.slug };
    const firstWeek = parisDaysBetween(user!.createdAt, now()) < FIRST_WEEK_DAYS;
    // Lot coupé (`FEATURE_FAVORITE_BOOST`, sauf admins) : choix pendant la 1re semaine seulement.
    if (!firstWeek && !(await featureFor(db, settings, req.user!.id, 'FEATURE_FAVORITE_BOOST'))) {
      return reply.code(409).send({ error: 'first_week_over' });
    }
    const key = forgeSeasonKey(now(), await economyRules(settings, db, now()));
    if (!firstWeek && user!.changedKey === key) {
      return reply.code(409).send({ error: 'favorite_season_limit' });
    }
    // Garde dans la requête : deux changements simultanés ne passent pas tous les deux.
    const updated = await db
      .update(users)
      .set({ favoriteFranchiseId: rows[0].id, favoriteChangedKey: firstWeek ? null : key })
      .where(
        and(
          eq(users.id, req.user!.id),
          firstWeek ? sql`true` : sql`${users.favoriteChangedKey} is distinct from ${key}`,
        ),
      )
      .returning({ id: users.id });
    if (!updated.length) return reply.code(409).send({ error: 'favorite_season_limit' });
    return { favorite: body.data.slug };
  });
};

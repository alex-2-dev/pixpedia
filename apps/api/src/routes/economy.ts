import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { users, wishlist, type Db, type Settings } from '@pixpedia/db';
import type { Rarity } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { loadCardViews } from '../cards';
import { ApiError, sendInvalid } from '../errors';
import { economyRules } from '../services/economy';
import { forgeCard, forgeStatus } from '../services/forge';
import { listMissions, rerollMission, trackMissionsNow } from '../services/missions';
import { requireFlag } from './settings';

const cardParams = z.object({ cardId: z.coerce.number().int().positive() });
const forgeBody = z.object({ idempotencyKey: z.uuid() }).strict();
const missionParams = z.object({ id: z.coerce.number().int().positive() });

/** Forge et liste de souhaits (spec §26.7), derrière `FEATURE_ECONOMY`. */
export const economyRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_ECONOMY')];

  /** Coût et possibilité de fabriquer une carte (fiche carte). */
  app.get('/forge/:cardId', { preHandler: guard }, async (req, reply) => {
    const params = cardParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    try {
      return await forgeStatus(
        db,
        req.user!.id,
        params.data.cardId,
        await economyRules(settings),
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
        return await forgeCard(
          db,
          req.user!.id,
          params.data.cardId,
          body.data.idempotencyKey,
          await economyRules(settings),
          now(),
        );
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /** Liste de souhaits, avec la jauge « 4 200 / 6 000 éclats » de chaque carte. */
  app.get('/wishlist', { preHandler: guard }, async (req) => {
    const rules = await economyRules(settings);
    const rows = await db
      .select({ cardId: wishlist.cardId })
      .from(wishlist)
      .where(eq(wishlist.userId, req.user!.id))
      .orderBy(asc(wishlist.createdAt));
    const views = await loadCardViews(
      db,
      rows.map((r) => r.cardId),
    );
    const [user] = await db
      .select({ shards: users.shards })
      .from(users)
      .where(eq(users.id, req.user!.id));
    return {
      shards: user!.shards,
      size: rules.config['forge.wishlistSize'],
      cards: rows.map((r) => {
        const view = views.get(r.cardId)!;
        return { ...view, forgeCost: rules.config['forge.costs'][view.rarity as Rarity] };
      }),
    };
  });

  app.put('/wishlist/:cardId', { preHandler: guard }, async (req, reply) => {
    const params = cardParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    const rules = await economyRules(settings);
    const userId = req.user!.id;
    const { rows } = await db.execute<{ discovered: boolean; count: number }>(sql`
      select exists (select 1 from user_cards where user_id = ${userId} and card_id = ${params.data.cardId}) as discovered,
             (select count(*)::int from wishlist where user_id = ${userId}) as count
    `);
    // Seulement une carte découverte : la forge ne fabrique que celles-là.
    if (!rows[0]!.discovered) return reply.code(409).send({ error: 'forge_not_discovered' });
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
    return { missions: await listMissions(db, req.user!.id, await economyRules(settings), now()) };
  });

  app.post('/missions/:id/reroll', { preHandler: guard }, async (req, reply) => {
    const params = missionParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    try {
      const rules = await economyRules(settings);
      await rerollMission(db, req.user!.id, params.data.id, rules, now());
      return { missions: await listMissions(db, req.user!.id, rules, now()) };
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });
};

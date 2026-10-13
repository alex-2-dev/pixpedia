import { randomInt } from 'node:crypto';
import { and, asc, desc, eq, ilike, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  cards,
  events,
  games,
  packOpenings,
  packTypes,
  userCards,
  users,
  type Db,
} from '@pixpedia/db';
import {
  EXTRA_STANDARD_PACK_SHARDS,
  collectionFiltersSchema,
  collectionQuerySchema,
  computePackStock,
  openPackSchema,
  recycleSchema,
  settingsSchema,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { loadCardViews } from '../cards';
import { ApiError, sendInvalid } from '../errors';
import { escapeLike } from '../games';
import { openPack, type DrawnCard, type PackConfig } from '../services/open-pack';
import { revealOpening } from '../services/reveal';
import { listDuplicates, recycle } from '../services/recycle';

export interface PlayerRouteOptions {
  db: Db;
  pack: PackConfig;
  randomInt?: (max: number) => number;
  now?: () => Date;
}

const cardIdParams = z.object({ id: z.coerce.number().int().positive() });
const openingParams = z.object({ id: z.coerce.number().int().positive() });
const revealSchema = z.object({ index: z.number().int().min(0).max(99) });

export const playerRoutes: FastifyPluginAsync<PlayerRouteOptions> = async (app, opts) => {
  const { db, pack } = opts;

  /** Vues des cartes révélées, avec leur finition et « nouvelle ». */
  const describeDrawn = async (drawn: DrawnCard[]) => {
    const views = await loadCardViews(
      db,
      drawn.map((c) => c.cardId),
    );
    return drawn.map((c) => ({
      ...views.get(c.cardId)!,
      finish: c.finish,
      isBound: c.isBound ?? false,
      isNew: c.isNew,
    }));
  };
  const now = opts.now ?? (() => new Date());
  const rng = opts.randomInt ?? ((max: number) => randomInt(max));

  app.get('/me', { preHandler: requireUser }, async (req) => {
    const [u] = await db.select().from(users).where(eq(users.id, req.user!.id));
    const at = now();
    const stock = computePackStock(
      { available: u!.packsAvailable, updatedAt: u!.packsUpdatedAt },
      at,
      pack,
    );
    return {
      /** Heure du serveur : le front cale son décompte dessus (horloge du téléphone décalée). */
      serverTime: at.toISOString(),
      id: u!.id,
      username: u!.username,
      role: u!.role,
      countryCode: u!.countryCode,
      emailVerified: u!.emailVerifiedAt !== null,
      packsAvailable: stock.available,
      packsMax: pack.max,
      nextPackAt: stock.nextPackAt,
      pityCounter: u!.pityCounter,
      shards: u!.shards,
      coins: u!.coins,
      reducedMotion: u!.reducedMotion,
      collectionFilters: u!.collectionFilters,
      /** false tant que le joueur n'a jamais vu d'animation Hall of Fame. */
      hofSeen: u!.firstHofSeenAt !== null,
    };
  });

  app.patch('/me/settings', { preHandler: requireUser }, async (req, reply) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    await db.update(users).set(parsed.data).where(eq(users.id, req.user!.id));
    return parsed.data;
  });

  app.patch('/me/collection-filters', { preHandler: requireUser }, async (req, reply) => {
    const parsed = collectionFiltersSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    await db
      .update(users)
      .set({ collectionFilters: parsed.data })
      .where(eq(users.id, req.user!.id));
    return parsed.data;
  });

  /** Le joueur a vu son premier Hall of Fame : les suivants pourront être sautés tout de suite. */
  app.post('/me/hof-seen', { preHandler: requireUser }, async (req) => {
    const [row] = await db
      .update(users)
      .set({ firstHofSeenAt: sql`coalesce(${users.firstHofSeenAt}, now())` })
      .where(eq(users.id, req.user!.id))
      .returning({ firstHofSeenAt: users.firstHofSeenAt });
    return { firstHofSeenAt: row!.firstHofSeenAt };
  });

  // Les taux de drop sont publics (spec §5.4).
  app.get('/packs', async () => {
    const types = await db
      .select({
        id: packTypes.id,
        code: packTypes.code,
        name: packTypes.name,
        cost: packTypes.cost,
        odds: packTypes.odds,
        finishOdds: packTypes.finishOdds,
        bindsCards: packTypes.bindsCards,
      })
      .from(packTypes)
      .where(eq(packTypes.isActive, true))
      .orderBy(asc(packTypes.id));
    return { packs: types, extraStandardPackShards: EXTRA_STANDARD_PACK_SHARDS };
  });

  /** Doublons recyclables : nombre d'exemplaires et éclats qu'ils rapporteraient. */
  app.get('/collection/duplicates', { preHandler: requireUser }, async (req) => {
    const { copies, shards } = await listDuplicates(db, req.user!.id);
    return { copies, shards };
  });

  app.post('/cards/recycle', { preHandler: requireUser }, async (req, reply) => {
    const parsed = recycleSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    try {
      return await recycle(db, req.user!.id, [parsed.data]);
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  app.post('/cards/recycle-duplicates', { preHandler: requireUser }, async (req, reply) => {
    const { items } = await listDuplicates(db, req.user!.id);
    if (!items.length) return { copies: 0, shardsGained: 0, shards: null };
    try {
      return await recycle(db, req.user!.id, items);
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  app.post(
    '/packs/open',
    { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = openPackSchema.safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      try {
        const result = await openPack(
          { db, randomInt: rng, now, pack },
          req.user!.id,
          parsed.data.packTypeId,
          parsed.data.idempotencyKey,
          parsed.data.useShards,
        );
        // Règle anti-fuite : ni rareté ni finition avant la révélation. Seul le nombre de cartes
        // part, plus celles déjà révélées si la requête est rejouée (rechargement de la page).
        const { cards: all, revealedCount, ...rest } = result;
        return {
          ...rest,
          total: all.length,
          revealedCount,
          revealed: await describeDrawn(all.slice(0, revealedCount)),
        };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /**
   * Vue d'une ouverture pour la reprendre : seules les cartes déjà révélées sont décrites,
   * les autres ne sont qu'un nombre (règle anti-fuite).
   */
  const describeOpening = async (o: typeof packOpenings.$inferSelect & { packName: string }) => {
    const all = o.cards as DrawnCard[];
    return {
      openingId: o.id,
      packTypeId: o.packTypeId,
      packName: o.packName,
      openedAt: o.openedAt,
      total: all.length,
      revealedCount: o.revealedCount,
      revealed: await describeDrawn(all.slice(0, o.revealedCount)),
    };
  };
  const openingsQuery = (where: SQL | undefined) =>
    db
      .select({ opening: packOpenings, packName: packTypes.name })
      .from(packOpenings)
      .innerJoin(packTypes, eq(packTypes.id, packOpenings.packTypeId))
      .where(where);

  /**
   * Tirages à révéler : ouverts (stock débité) mais pas encore vus jusqu'au bout. Les cartes
   * n'entrent au classeur qu'à leur révélation ; ces ouvertures n'expirent jamais.
   */
  app.get('/openings/pending', { preHandler: requireUser }, async (req) => {
    const rows = await openingsQuery(
      and(
        eq(packOpenings.userId, req.user!.id),
        sql`${packOpenings.revealedCount} < jsonb_array_length(${packOpenings.cards})`,
      ),
    )
      .orderBy(asc(packOpenings.openedAt), asc(packOpenings.id))
      .limit(50);
    return {
      openings: await Promise.all(
        rows.map((r) => describeOpening({ ...r.opening, packName: r.packName })),
      ),
    };
  });

  /** Une ouverture du joueur (reprise, ou retour au récap depuis la fiche d'une carte). */
  app.get('/packs/openings/:id', { preHandler: requireUser }, async (req, reply) => {
    const params = openingParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    const [row] = await openingsQuery(
      and(eq(packOpenings.userId, req.user!.id), eq(packOpenings.id, params.data.id)),
    );
    if (!row) return reply.code(404).send({ error: 'opening_not_found' });
    return describeOpening({ ...row.opening, packName: row.packName });
  });

  /** Révèle la carte `index` d'une ouverture (dans l'ordre : pas de saut en avant). */
  app.post(
    '/packs/openings/:id/reveal',
    { preHandler: requireUser, config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = openingParams.safeParse(req.params);
      const body = revealSchema.safeParse(req.body);
      if (!params.success) return sendInvalid(reply, params.error);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        const { cards: revealed, total } = await revealOpening(
          db,
          req.user!.id,
          params.data.id,
          body.data.index + 1,
          now(),
        );
        const card = revealed[body.data.index];
        if (!card) return reply.code(404).send({ error: 'card_not_found' });
        const [view] = await describeDrawn([card]);
        return { index: body.data.index, total, card: view };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /** « Tout révéler » : toutes les cartes d'une ouverture. */
  app.post(
    '/packs/openings/:id/reveal-all',
    { preHandler: requireUser, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = openingParams.safeParse(req.params);
      if (!params.success) return sendInvalid(reply, params.error);
      try {
        const { cards: revealed } = await revealOpening(
          db,
          req.user!.id,
          params.data.id,
          Infinity,
          now(),
        );
        return { cards: await describeDrawn(revealed) };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  app.get('/collection', { preHandler: requireUser }, async (req, reply) => {
    const parsed = collectionQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const q = parsed.data;

    const filters: SQL[] = [eq(userCards.userId, req.user!.id)];
    if (q.rarity) filters.push(eq(cards.rarity, q.rarity));
    if (q.family) filters.push(eq(cards.family, q.family));
    if (q.finish) filters.push(eq(userCards.finish, q.finish));
    if (q.search) filters.push(ilike(games.name, `%${escapeLike(q.search)}%`));
    const where = and(...filters);

    const rarityOrder = sql`array_position(array['hof','final','boss','combo','bonus','starter'], ${cards.rarity})`;
    const orderBy = {
      recent: [desc(userCards.firstObtainedAt)],
      rarity: [asc(rarityOrder), asc(games.name)],
      name: [asc(games.name)],
      year: [desc(games.firstReleaseDate), asc(games.name)],
    }[q.sort];

    const [rows, [total]] = await Promise.all([
      db
        .select({
          copyId: userCards.id,
          cardId: userCards.cardId,
          finish: userCards.finish,
          isBound: userCards.isBound,
          eventName: events.name,
          quantity: userCards.quantity,
          isFavorite: userCards.isFavorite,
          firstObtainedAt: userCards.firstObtainedAt,
        })
        .from(userCards)
        .innerJoin(cards, eq(cards.id, userCards.cardId))
        .innerJoin(games, eq(games.id, cards.gameId))
        .leftJoin(events, eq(events.id, userCards.eventId))
        .where(where)
        .orderBy(...orderBy, asc(userCards.cardId), asc(userCards.finish))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(userCards)
        .innerJoin(cards, eq(cards.id, userCards.cardId))
        .innerJoin(games, eq(games.id, cards.gameId))
        .where(where),
    ]);
    const views = await loadCardViews(
      db,
      rows.map((r) => r.cardId),
    );

    return {
      page: q.page,
      pageSize: q.pageSize,
      total: total!.n,
      // Toute carte du classeur est découverte : son dos spécial peut s'afficher.
      cards: rows.map((r) => ({ ...views.get(r.cardId)!, ...r, discovered: true })),
    };
  });

  // Détail d'une carte : public si le jeu est éligible, sinon réservé à ceux qui la possèdent.
  app.get('/cards/:id', async (req, reply) => {
    const parsed = cardIdParams.safeParse(req.params);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const cardId = parsed.data.id;

    const [view] = (await loadCardViews(db, [cardId])).values();
    if (!view) return reply.code(404).send({ error: 'card_not_found' });
    const [game] = await db
      .select({
        slug: games.slug,
        summary: games.summary,
        developer: games.developerName,
        status: games.status,
      })
      .from(games)
      .where(eq(games.id, view.gameId));
    const owned = req.user
      ? await db
          .select({
            copyId: userCards.id,
            finish: userCards.finish,
            isBound: userCards.isBound,
            quantity: userCards.quantity,
            firstObtainedAt: userCards.firstObtainedAt,
            eventName: events.name,
          })
          .from(userCards)
          .leftJoin(events, eq(events.id, userCards.eventId))
          .where(and(eq(userCards.userId, req.user.id), eq(userCards.cardId, cardId)))
          .orderBy(asc(userCards.firstObtainedAt))
      : [];
    if (game!.status !== 'eligible' && owned.length === 0) {
      return reply.code(404).send({ error: 'card_not_found' });
    }
    const { rows: platforms } = await db.execute<{ name: string }>(sql`
      select p.name from game_platforms gp join platforms p on p.id = gp.platform_id
      where gp.game_id = ${view.gameId} and p.is_official order by p.id
    `);

    return {
      ...view,
      summary: game!.summary,
      developer: game!.developer,
      platforms: platforms.map((p) => p.name),
      // Attribution et lien vers la fiche IGDB (spec §20.2).
      igdbUrl: `https://www.igdb.com/games/${game!.slug}`,
      owned,
      /**
       * Découverte = au moins un exemplaire possédé (les lignes user_cards ne sont jamais
       * supprimées). Sans découverte, le front n'affiche que le dos standard (spec §24.4).
       */
      discovered: owned.length > 0,
    };
  });
};

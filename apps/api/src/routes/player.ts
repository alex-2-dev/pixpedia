import { REFERRAL_PACK_CODE, WELCOME_PACK_CODE, openReferralPack } from '../services/referral-pack';
import { openSubscriberPack } from '../services/subscription';
import { cardBackOf } from '../services/octets-shop';
import { checkAchievementsLater } from '../services/achievements';
import { CLAN_PACK_CODE, openClanPack } from '../services/clan-pack';
import { randomInt } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  cards,
  events,
  games,
  packOpenings,
  packTypes,
  seasonCards,
  seasons,
  userCards,
  users,
  type Db,
  type Settings,
  gameTranslations,
  translateGames,
} from '@pixpedia/db';
import {
  EXTRA_STANDARD_PACK_SHARDS,
  computePackStock,
  openPackBatchSchema,
  openPackSchema,
  LIST_KEYS,
  decodeList,
  sortDir,
  listSchema,
  duplicatesQuerySchema,
  recycleDuplicatesSchema,
  recycleSchema,
  tradeMarkSchema,
  type ListKey,
  copyEdition,
  displayedEdition,
  groupEditions,
  type CopyEdition,
  type EditionGroup,
  parseCardVersion,
  perCardSlots,
  settingsSchema,
  pixPrefsSchema,
  SUBSCRIBER_PACK_CODE,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import {
  applyLooks,
  loadCardViews,
  loadSeasonVersions,
  withSeasonVersion,
  loadEditionLooks,
  lookOptions,
  withEdition,
  withSeasonRarity,
} from '../cards';
import { ApiError, sendInvalid } from '../errors';
import { nameMatches } from '../games';
import { openPack, type DrawnCard, type PackConfig } from '../services/open-pack';
import { SEASON_PACK_CODE, openSeasonPack } from '../services/season-pack';
import { COLLECTION_PACK_CODE, openCollectionPack } from '../services/collection-pack';
import { COMBAT_PACK_CODE, openCombatPack } from '../services/combat-pack';
import { revealOpening } from '../services/reveal';
import { claimDailyLogin, economyRules, lockRecycleWeek, shopWeekUsage } from '../services/economy';
import { packMaxFor, streakStatus } from '../services/retention';
import { copyTarget, listDuplicates, markForTrade, recycle } from '../services/recycle';

export interface PlayerRouteOptions {
  db: Db;
  settings: Settings;
  pack: PackConfig;
  randomInt?: (max: number) => number;
  now?: () => Date;
}

const cardIdParams = z.object({ id: z.coerce.number().int().positive() });
const lookBody = z.object({ gameId: z.number().int().positive().nullable() }).strict();
const openingParams = z.object({ id: z.coerce.number().int().positive() });
const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
const listParams = z.object({ list: z.enum(LIST_KEYS as [ListKey, ...ListKey[]]) });
const interfacePreferencesSchema = z
  .object({
    sidebarCollapsed: z.boolean().optional(),
    /** Sons du jeu (lot 6) et leur volume (0 à 1). */
    sound: z.boolean().optional(),
    soundVolume: z.number().min(0).max(1).optional(),
    theme: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional(),
    /** Pix (25/10) : objet complet, remplacé tel quel. */
    pix: pixPrefsSchema.optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, 'Rien à enregistrer');
const revealSchema = z.object({ index: z.number().int().min(0).max(99) });
const revealBatchSchema = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, 'ids en double'),
});

export const playerRoutes: FastifyPluginAsync<PlayerRouteOptions> = async (app, opts) => {
  const { db, pack, settings } = opts;

  /** Vues des cartes révélées, avec leur finition et « nouvelle ». */
  const describeDrawn = async (drawn: DrawnCard[]) => {
    const views = await loadCardViews(
      db,
      drawn.map((c) => c.cardId),
    );
    const looks = await loadEditionLooks(
      db,
      drawn.flatMap((c) => (c.editionGameId ? [c.editionGameId] : [])),
    );
    const seasonIds = [...new Set(drawn.flatMap((c) => (c.seasonId ? [c.seasonId] : [])))];
    const seasonRows = seasonIds.length
      ? await db
          .select({
            id: seasons.id,
            code: seasons.code,
            number: seasons.number,
            theme: seasons.themeSlug,
            cards: sql<number>`(select count(*)::int from season_cards sc where sc.season_id = ${seasons.id})`,
          })
          .from(seasons)
          .where(inArray(seasons.id, seasonIds))
      : [];
    return drawn.map((c) => {
      const view = withEdition(
        views.get(c.cardId)!,
        c.editionGameId ? looks.get(c.editionGameId) : undefined,
      );
      const season = c.seasonId ? seasonRows.find((s) => s.id === c.seasonId) : undefined;
      return {
        // Édition Saison : rareté du set de saison, sceau de la saison.
        ...(season ? withSeasonRarity(view, c.rarity) : view),
        season: season
          ? {
              code: season.code,
              number: season.number,
              cards: season.cards,
              theme: season.theme,
            }
          : null,
        finish: c.finish,
        isBound: c.isBound ?? false,
        isNew: c.isNew,
        combat: c.combat ?? false,
        vip: c.vip ?? false,
      };
    });
  };
  const now = opts.now ?? (() => new Date());
  const rng = opts.randomInt ?? ((max: number) => randomInt(max));

  app.get('/me', { preHandler: requireUser }, async (req) => {
    const at = now();
    const rules = await economyRules(settings, db, now());
    // Connexion du jour : éclats versés une fois par jour (économie ouverte).
    const [created] = await db
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, req.user!.id));
    const daily = await claimDailyLogin(db, req.user!.id, created!.createdAt, rules, at);
    const [u] = await db.select().from(users).where(eq(users.id, req.user!.id));
    // Stock maximum du joueur : bonus de la saison précédente finie en Or (01/11).
    const max = await packMaxFor(db, u!.id, pack.max, rules, at);
    const stock = computePackStock(
      { available: u!.packsAvailable, updatedAt: u!.packsUpdatedAt },
      at,
      { ...pack, max },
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
      packsMax: max,
      nextPackAt: stock.nextPackAt,
      pityCounter: u!.pityCounter,
      shards: u!.shards,
      boundShards: u!.boundShards,
      autoRecycleStarter: u!.autoRecycleStarter,
      coins: u!.coins,
      reducedMotion: u!.reducedMotion,
      preferences: u!.preferences,
      /** Création du compte : 7 premiers jours (Pix, §26.10). */
      createdAt: u!.createdAt.toISOString(),
      /** false tant que le joueur n'a jamais vu d'animation Hall of Fame. */
      hofSeen: u!.firstHofSeenAt !== null,
      /** Éclats de connexion versés à l'instant (toast), `null` sinon. */
      dailyReward: daily?.amount ?? null,
      /** Cadeau de série versé à l'instant (toast), `null` sinon. */
      streakReward:
        daily?.streak && (daily.streak.shards || daily.streak.seasonPacks) ? daily.streak : null,
      /** Série de connexion (01/11, `FEATURE_LOGIN_STREAK`), `null` si le lot est fermé. */
      streak: await streakStatus(db, u!.id, rules, at),
      /** Dos de carte décoratif acheté en Octets (12/12), s'il est encore possédé. */
      cardBackRef: await cardBackOf(db, u!.id),
      /** Jauges de la semaine (économie ouverte), `null` sinon. */
      economy: rules.enabled
        ? {
            shop: await shopWeekUsage(db, u!.id, rules, at),
            recycle: await lockRecycleWeek(db, u!.id, rules, at).then((a) => ({
              earned: a.earned,
              cap: a.cap,
            })),
          }
        : null,
    };
  });

  app.patch('/me/settings', { preHandler: requireUser }, async (req, reply) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    if (Object.keys(parsed.data).length) {
      await db.update(users).set(parsed.data).where(eq(users.id, req.user!.id));
    }
    return parsed.data;
  });

  /** Derniers tri, filtres et recherche d'une liste, retrouvés sur tous les appareils. */
  app.put('/me/preferences/lists/:list', { preHandler: requireUser }, async (req, reply) => {
    const params = listParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    const body = listSchema(params.data.list).safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    await db
      .update(users)
      .set({
        preferences: sql`jsonb_set(
          jsonb_set(${users.preferences}, '{lists}', coalesce(${users.preferences}->'lists', '{}'::jsonb)),
          ${`{lists,${params.data.list}}`}::text[], ${JSON.stringify(body.data)}::jsonb)`,
      })
      .where(eq(users.id, req.user!.id));
    return body.data;
  });

  /** « Réinitialiser » : la liste revient aux valeurs par défaut. */
  app.delete('/me/preferences/lists/:list', { preHandler: requireUser }, async (req, reply) => {
    const params = listParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    await db
      .update(users)
      .set({ preferences: sql`${users.preferences} #- ${`{lists,${params.data.list}}`}::text[]` })
      .where(eq(users.id, req.user!.id));
    return reply.code(204).send();
  });

  /** Préférences d'interface hors listes (menu replié). */
  app.patch('/me/preferences', { preHandler: requireUser }, async (req, reply) => {
    const parsed = interfacePreferencesSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    await db
      .update(users)
      .set({ preferences: sql`${users.preferences} || ${JSON.stringify(parsed.data)}::jsonb` })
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
      // Packs hors boutique (pack standard…) ; les packs de set sont listés par `/shop`.
      .where(and(eq(packTypes.isActive, true), sql`not (${packTypes.filter} ? 'set')`))
      .orderBy(asc(packTypes.id));
    return { packs: types, extraStandardPackShards: EXTRA_STANDARD_PACK_SHARDS };
  });

  /** Doublons recyclables : nombre d'exemplaires et éclats qu'ils rapporteraient. */
  /** Doublons transformables, avec le total d'éclats (et d'éclats liés) possibles. */
  app.get('/collection/duplicates', { preHandler: requireUser }, async (req, reply) => {
    const parsed = duplicatesQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const list = await listDuplicates(db, req.user!.id, parsed.data.rarity, {
      rules: await economyRules(settings, db, now()),
      now: now(),
    });
    const views = await applyLooks(
      db,
      req.user!.id,
      await loadCardViews(
        db,
        list.items.map((i) => i.cardId),
      ),
    );
    return {
      ...list,
      items: list.items.map((i) => ({ ...i, name: views.get(i.cardId)?.name ?? '' })),
    };
  });

  app.post('/cards/recycle', { preHandler: requireUser }, async (req, reply) => {
    const parsed = recycleSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const { idempotencyKey, copyId, ...item } = parsed.data;
    try {
      const target = copyId ? await copyTarget(db, req.user!.id, item.cardId, copyId) : item;
      return await recycle(
        db,
        req.user!.id,
        [{ ...target, quantity: item.quantity }],
        idempotencyKey,
        {
          rules: await economyRules(settings, db, now()),
          now: now(),
        },
      );
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  /** Action groupée : un exemplaire de chaque gardé, le reste transformé (par rareté). */
  app.post('/cards/recycle-duplicates', { preHandler: requireUser }, async (req, reply) => {
    const parsed = recycleDuplicatesSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const rules = await economyRules(settings, db, now());
    const { items } = await listDuplicates(db, req.user!.id, parsed.data.rarities, {
      rules,
      now: now(),
    });
    try {
      return await recycle(
        db,
        req.user!.id,
        // Plafond hebdomadaire : les doublons qui rapportent le plus passent d'abord.
        [...items]
          .sort((a, b) => b.value / b.quantity - a.value / a.quantity)
          .map(({ cardId, finish, isBound, combat, vip, quantity }) => ({
            cardId,
            finish,
            isBound,
            combat,
            vip,
            quantity,
          })),
        parsed.data.idempotencyKey,
        { rules, now: now() },
      );
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  app.post('/cards/trade-mark', { preHandler: requireUser }, async (req, reply) => {
    const parsed = tradeMarkSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const { copyId, ...item } = parsed.data;
    try {
      if (copyId) {
        // Exemplaire précis : une carte liée ne s'échange jamais.
        const target = await copyTarget(db, req.user!.id, item.cardId, copyId);
        if (target.isBound) return reply.code(409).send({ error: 'not_tradeable' });
        return await markForTrade(db, req.user!.id, { ...target, quantity: item.quantity });
      }
      return await markForTrade(db, req.user!.id, item);
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  /**
   * Ouverture d'un pack, quel que soit son type (même aiguillage pour `/packs/open` et
   * `/packs/open-batch`). Chaque pack a sa propre transaction et sa clé d'idempotence.
   */
  const openOne = async (
    userId: number,
    input: { packTypeId: number; idempotencyKey: string; useShards: boolean },
    code: string | undefined,
    rules: Awaited<ReturnType<typeof economyRules>>,
  ) => {
    const deps = { db, settings, randomInt: rng, now };
    const result =
      code === SUBSCRIBER_PACK_CODE
        ? // Pack abonné Pixpedia+ (12/12) : un par jour, cartes liées.
          await openSubscriberPack(deps, userId, input.idempotencyKey)
        : code === REFERRAL_PACK_CODE || code === WELCOME_PACK_CODE
          ? await openReferralPack(
              code === REFERRAL_PACK_CODE ? 'referral' : 'welcome',
              deps,
              userId,
              input.idempotencyKey,
            )
          : code === CLAN_PACK_CODE
            ? await openClanPack(deps, userId, input.idempotencyKey)
            : code === COMBAT_PACK_CODE
              ? await openCombatPack(deps, userId, input.idempotencyKey)
              : code === COLLECTION_PACK_CODE
                ? await openCollectionPack(deps, userId, input.idempotencyKey)
                : code === SEASON_PACK_CODE
                  ? // Pack de saison (lot 3a) : même route, même révélation, tirage dans le set de la saison.
                    await openSeasonPack({ ...deps, rules }, userId, input.idempotencyKey)
                  : await openPack(
                      { db, randomInt: rng, now, pack, rules },
                      userId,
                      input.packTypeId,
                      input.idempotencyKey,
                      input.useShards,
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
  };
  const packCode = async (packTypeId: number) =>
    (
      await db.select({ code: packTypes.code }).from(packTypes).where(eq(packTypes.id, packTypeId))
    )[0]?.code;

  app.post(
    '/packs/open',
    { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = openPackSchema.safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      try {
        const rules = await economyRules(settings, db, now());
        return await openOne(
          req.user!.id,
          parsed.data,
          await packCode(parsed.data.packTypeId),
          rules,
        );
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /**
   * Plusieurs packs du même type en une requête (« Ouvrir 5 », « Tout ouvrir », 05/12) : un
   * aller-retour au lieu d'un par pack. Ouverts dans l'ordre, chacun dans sa transaction avec sa
   * clé (un nouvel envoi rejoue les tirages faits, sans rien débiter deux fois). Au premier refus
   * (stock, éclats, limite), on s'arrête : les packs déjà ouverts sont renvoyés avec l'erreur.
   */
  app.post(
    '/packs/open-batch',
    { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = openPackBatchSchema.safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      const { packTypeId, idempotencyKeys, useShards } = parsed.data;
      const rules = await economyRules(settings, db, now());
      const code = await packCode(packTypeId);
      const openings: Awaited<ReturnType<typeof openOne>>[] = [];
      for (const idempotencyKey of idempotencyKeys) {
        try {
          openings.push(
            await openOne(req.user!.id, { packTypeId, idempotencyKey, useShards }, code, rules),
          );
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
          if (!openings.length) return reply.code(err.status).send({ error: err.code });
          return { openings, error: err.code };
        }
      }
      return { openings };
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
          await economyRules(settings, db, now()),
        );
        const card = revealed[body.data.index];
        if (!card) return reply.code(404).send({ error: 'card_not_found' });
        // Succès : vérifiés une fois le pack entièrement révélé.
        if (body.data.index + 1 === total)
          checkAchievementsLater(db, settings, req.user!.id, now(), (e) => app.log.error(e));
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
          await economyRules(settings, db, now()),
        );
        checkAchievementsLater(db, settings, req.user!.id, now(), (e) => app.log.error(e));
        return { cards: await describeDrawn(revealed) };
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      }
    },
  );

  /**
   * « Tout révéler » sur plusieurs packs (05/12) : un aller-retour au lieu d'un par pack. Chaque
   * ouverture est révélée dans sa propre transaction, dans l'ordre ; les succès sont vérifiés
   * une fois à la fin. Une ouverture absente (ou d'un autre joueur) arrête tout avant la suite.
   */
  app.post(
    '/packs/openings/reveal-batch',
    { preHandler: requireUser, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = revealBatchSchema.safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      const rules = await economyRules(settings, db, now());
      const openings: { openingId: number; cards: Awaited<ReturnType<typeof describeDrawn>> }[] =
        [];
      try {
        for (const openingId of parsed.data.ids) {
          const { cards: revealed } = await revealOpening(
            db,
            req.user!.id,
            openingId,
            Infinity,
            now(),
            rules,
          );
          openings.push({ openingId, cards: await describeDrawn(revealed) });
        }
      } catch (err) {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
        throw err;
      } finally {
        if (openings.length)
          checkAchievementsLater(db, settings, req.user!.id, now(), (e) => app.log.error(e));
      }
      return { openings };
    },
  );

  app.get('/collection', { preHandler: requireUser }, async (req, reply) => {
    const parsed = pageQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const q = parsed.data;
    const userId = req.user!.id;
    // Mêmes paramètres que l'URL du Codex : rareté, famille, édition et plateforme multiples.
    const f = decodeList('codex', new URL(req.url, 'http://local').searchParams);
    const view = f.view ?? 'compact';

    // Rareté effective : celle du set de la saison pour un exemplaire de saison.
    const rarityExpr = sql`coalesce(${seasonCards.rarity}, ${cards.rarity})`;
    // Classeur = collection classique : les exemplaires de saison vont dans l'album de leur
    // saison (`/albums/:code`), avec sa rareté et sa progression propres.
    const filters: SQL[] = [eq(userCards.userId, userId), isNull(userCards.seasonId)];
    if (f.rarity) filters.push(sql`${rarityExpr} in ${f.rarity}`);
    if (f.family) filters.push(inArray(cards.family, f.family));
    if (f.finish) {
      // Filtre « Finition / Édition » : seulement les exemplaires de ces éditions.
      // Même règle que `copyEdition` : l'Édition Combat passe devant la finition.
      const parts = f.finish.map((e) =>
        e === 'combat'
          ? sql`${userCards.combat}`
          : e === 'vip'
            ? sql`(${userCards.vip} and not ${userCards.combat})`
            : e === 'normal' || e === 'holo' || e === 'fullart' || e === 'arena'
              ? sql`(${userCards.finish} = ${e} and not ${userCards.combat} and not ${userCards.vip})`
              : sql`false`,
      );
      filters.push(sql`(${sql.join(parts, sql` or `)})`);
    }
    if (f.platform) {
      filters.push(sql`exists (select 1 from game_platforms gp join platforms p on p.id = gp.platform_id
        where gp.game_id = ${cards.gameId} and p.slug in ${f.platform})`);
    }
    if (f.dupes) filters.push(gt(userCards.quantity, 1));
    if (f.search) filters.push(nameMatches(games.name, f.search));

    const sort = f.sort ?? 'recent';
    const order = sortDir(sort, f.dir) === 'asc' ? asc : desc;
    const rarityRankSql = sql`array_position(array['starter','bonus','combo','boss','final','hof'], ${rarityExpr})`;
    const orderBy = {
      recent: [order(userCards.firstObtainedAt)],
      rarity: [order(rarityRankSql), asc(games.name)],
      name: [order(games.name)],
      year: [order(games.firstReleaseDate), asc(games.name)],
      copies: [order(userCards.quantity), asc(games.name)],
    }[sort];

    // Tous les exemplaires qui correspondent, dans l'ordre du tri : les éditions d'un jeu sont
    // ensuite regroupées, et le jeu garde la place de son premier exemplaire.
    const rows = await db
      .select({
        copyId: userCards.id,
        cardId: userCards.cardId,
        gameId: cards.gameId,
        finish: userCards.finish,
        isBound: userCards.isBound,
        eventName: events.name,
        quantity: userCards.quantity,
        seasonId: userCards.seasonId,
        combat: userCards.combat,
        vip: userCards.vip,
        isFavorite: userCards.isFavorite,
        firstObtainedAt: userCards.firstObtainedAt,
      })
      .from(userCards)
      .innerJoin(cards, eq(cards.id, userCards.cardId))
      .innerJoin(games, eq(games.id, cards.gameId))
      .leftJoin(events, eq(events.id, userCards.eventId))
      .leftJoin(
        seasonCards,
        and(eq(seasonCards.seasonId, userCards.seasonId), eq(seasonCards.cardId, userCards.cardId)),
      )
      .where(and(...filters))
      .orderBy(...orderBy, asc(userCards.cardId), asc(userCards.id));

    type Row = (typeof rows)[number];
    const byCard = new Map<number, Row[]>();
    for (const r of rows) {
      const list = byCard.get(r.cardId);
      if (list) list.push(r);
      else byCard.set(r.cardId, [r]);
    }
    const cardIds = [...byCard.keys()];
    const { rows: prefs } = await db.execute<{ game_id: number; preferred_copy_id: number }>(sql`
      select game_id, preferred_copy_id from user_card_display where user_id = ${userId}
    `);
    const preferred = new Map(prefs.map((p) => [p.game_id, Number(p.preferred_copy_id)]));

    // Une vignette par jeu (compact) ou par édition (complet).
    const editionFilter = f.finish as CopyEdition[] | undefined;
    type Tile = { cardId: number; group: EditionGroup; groups: EditionGroup[]; rows: Row[] };
    const tiles: Tile[] = [];
    for (const [cardId, list] of byCard) {
      const groups = groupEditions(
        list.map((r) => ({
          copyId: r.copyId,
          edition: copyEdition(r),
          quantity: r.quantity,
        })),
      );
      if (view === 'full') {
        for (const group of groups) tiles.push({ cardId, group, groups, rows: list });
      } else {
        const group = displayedEdition(groups, preferred.get(list[0]!.gameId), editionFilter);
        tiles.push({ cardId, group, groups, rows: list });
      }
    }
    const pageTiles = tiles.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    const pageCardIds = [...new Set(pageTiles.map((t) => t.cardId))];
    const views = await applyLooks(db, userId, await loadCardViews(db, pageCardIds));
    const seasonVersions = await loadSeasonVersions(db, pageCardIds);
    // Cartes aussi présentes dans un album de saison du joueur : petit lien vers la version Saison.
    const { rows: albumRows } = pageCardIds.length
      ? await db.execute<{ card_id: number; code: string }>(sql`
          select distinct uc.card_id, s.code from user_cards uc join seasons s on s.id = uc.season_id
          where uc.user_id = ${userId} and uc.card_id = any(${sql.param(pageCardIds)}::int[])
          order by s.code
        `)
      : { rows: [] };

    return {
      page: q.page,
      pageSize: q.pageSize,
      view,
      // Compteur de collection : toujours par jeu, quel que soit le mode.
      total: cardIds.length,
      tiles: tiles.length,
      // Toute carte du classeur est découverte : son dos spécial peut s'afficher. Une édition
      // Saison a la rareté du set de sa saison (Édition Saison).
      cards: pageTiles.map(({ cardId, group, groups, rows: list }) => {
        const copy = list.find((r) => r.copyId === group.copyId)!;
        const base = views.get(cardId)!;
        const v = copy.seasonId
          ? seasonVersions.get(cardId)?.find((x) => x.seasonId === copy.seasonId)
          : undefined;
        const gameId = copy.gameId;
        return {
          ...(v ? withSeasonVersion(base, v) : base),
          copyId: copy.copyId,
          cardId,
          finish: copy.finish,
          isBound: copy.isBound,
          combat: copy.combat,
          vip: copy.vip,
          eventName: copy.eventName,
          isFavorite: list.some((r) => r.isFavorite),
          firstObtainedAt: copy.firstObtainedAt,
          quantity: group.quantity,
          copyEdition: group.edition,
          // Présentation de chaque édition possédée : la vignette change d'édition sur place.
          editions: groups.map((g) => {
            const c = list.find((r) => r.copyId === g.copyId)!;
            const sv = c.seasonId
              ? seasonVersions.get(cardId)?.find((x) => x.seasonId === c.seasonId)
              : undefined;
            return {
              edition: g.edition,
              copyId: g.copyId,
              quantity: g.quantity,
              finish: c.finish,
              isBound: c.isBound,
              combat: c.combat,
              vip: c.vip,
              eventName: c.eventName,
              rarity: sv ? sv.rarity : base.rarity,
              season: sv
                ? { code: sv.code, number: sv.number, cards: sv.cards, theme: sv.theme }
                : null,
            };
          }),
          gameId,
          preferred: view === 'compact' && preferred.get(gameId) !== undefined,
          alsoInSeasons: albumRows.filter((a) => a.card_id === cardId).map((a) => a.code),
          discovered: true,
        };
      }),
    };
  });

  /**
   * Édition affichée en mode compact (flèches de la vignette), par jeu, sur tous les appareils.
   * `copyId: null` revient à la meilleure édition possédée.
   */
  app.put('/collection/display/:gameId', { preHandler: requireUser }, async (req, reply) => {
    const params = z.object({ gameId: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z
      .object({ copyId: z.number().int().positive().nullable() })
      .strict()
      .safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    const userId = req.user!.id;
    const { gameId } = params.data;
    if (body.data.copyId === null) {
      await db.execute(
        sql`delete from user_card_display where user_id = ${userId} and game_id = ${gameId}`,
      );
      return { gameId, copyId: null };
    }
    // Exemplaire du joueur, d'une carte de ce jeu.
    const { rows } = await db.execute(sql`
      select 1 from user_cards uc join cards c on c.id = uc.card_id
      where uc.id = ${body.data.copyId} and uc.user_id = ${userId} and c.game_id = ${gameId}
    `);
    if (!rows.length) return reply.code(404).send({ error: 'copy_not_found' });
    await db.execute(sql`
      insert into user_card_display (user_id, game_id, preferred_copy_id)
      values (${userId}, ${gameId}, ${body.data.copyId})
      on conflict (user_id, game_id) do update set preferred_copy_id = excluded.preferred_copy_id, updated_at = now()
    `);
    return { gameId, copyId: body.data.copyId };
  });

  /**
   * « Afficher comme » : édition affichée pour cette carte (nom et jaquette), parmi la carte
   * d'origine et les éditions déjà tirées. `gameId: null` revient à la carte d'origine.
   */
  app.put('/cards/:id/look', { preHandler: requireUser }, async (req, reply) => {
    const params = cardIdParams.safeParse(req.params);
    const body = lookBody.safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    const cardId = params.data.id;
    const base = (await loadCardViews(db, [cardId])).get(cardId);
    if (!base) return reply.code(404).send({ error: 'card_not_found' });
    const options = await lookOptions(db, req.user!.id, cardId, base);
    // `null` ou le jeu de la carte : l'original, affichage par défaut (aucun choix gardé).
    const gameId = body.data.gameId === base.gameId ? null : body.data.gameId;
    if (gameId !== null && !options.choices.some((c) => c.gameId === gameId)) {
      return reply.code(409).send({ error: 'edition_locked' });
    }
    if (gameId === null) {
      await db.execute(
        sql`delete from user_card_looks where user_id = ${req.user!.id} and card_id = ${cardId}`,
      );
    } else {
      await db.execute(sql`
        insert into user_card_looks (user_id, card_id, game_id) values (${req.user!.id}, ${cardId}, ${gameId})
        on conflict (user_id, card_id) do update set game_id = excluded.game_id, updated_at = now()
      `);
    }
    const view = (await applyLooks(db, req.user!.id, new Map([[cardId, base]]))).get(cardId)!;
    return { ...view, looks: { ...options, current: gameId } };
  });

  // Détail d'une carte : public si le jeu est éligible, sinon réservé à ceux qui la possèdent.
  app.get('/cards/:id', async (req, reply) => {
    const parsed = cardIdParams.safeParse(req.params);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const cardId = parsed.data.id;

    const base = (await loadCardViews(db, [cardId])).get(cardId);
    if (!base) return reply.code(404).send({ error: 'card_not_found' });
    // Version affichée (`?version=classic|S0|S1…`) : la version Saison a la rareté du set de sa
    // saison, son sceau, ses taux (packs de saison) et ses propres exemplaires.
    const seasonVersions = (await loadSeasonVersions(db, [cardId])).get(cardId) ?? [];
    const wanted = parseCardVersion((req.query as { version?: string }).version);
    const season = seasonVersions.find((v) => v.code === wanted) ?? null;
    const looked = (await applyLooks(db, req.user?.id, new Map([[cardId, base]]))).get(cardId)!;
    const view = season ? withSeasonVersion(looked, season) : looked;
    // « Afficher comme » : la carte d'origine et les éditions déjà tirées par le joueur.
    const looks = req.user ? await lookOptions(db, req.user.id, cardId, base) : null;
    const versions = [
      { key: 'classic', label: 'Classique', rarity: base.rarity },
      ...seasonVersions.map((v) => ({
        key: v.code,
        label: `Saison ${v.number}`,
        rarity: v.rarity,
        setName: v.name,
      })),
    ];
    const odds = season
      ? perCardSlots((await settings.economy(season.seasonId))['seasonPack.odds'])
      : null;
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
            forTrade: userCards.forTrade,
            locked: userCards.lockedQuantity,
            firstObtainedAt: userCards.firstObtainedAt,
            eventName: events.name,
            seasonId: userCards.seasonId,
            combat: userCards.combat,
            vip: userCards.vip,
          })
          .from(userCards)
          .leftJoin(events, eq(events.id, userCards.eventId))
          .where(and(eq(userCards.userId, req.user.id), eq(userCards.cardId, cardId)))
          .orderBy(asc(userCards.firstObtainedAt))
      : [];
    // Exemplaires de la version affichée : classique ou Saison, deux collections séparées
    // (la découverte et le dos spécial suivent la version).
    const ownedHere = owned.filter((o) =>
      season ? o.seasonId === season.seasonId : o.seasonId === null,
    );
    // Éditions possédées de chaque exemplaire (le reste de `quantity` est l'original).
    const { rows: editionRows } = owned.length
      ? await db.execute<{ copy_id: number; game_id: number; quantity: number }>(sql`
          select user_card_id as copy_id, game_id, quantity from user_card_editions
          where user_card_id = any(${sql.param(owned.map((o) => o.copyId))}::bigint[])
        `)
      : { rows: [] };
    const editionLooks = await loadEditionLooks(db, [
      ...new Set(editionRows.map((e) => e.game_id)),
    ]);
    const ownedWithEditions = ownedHere.map(({ seasonId: _s, ...o }) => ({
      ...o,
      editions: editionRows
        .filter((e) => Number(e.copy_id) === o.copyId)
        .map((e) => ({ ...editionLooks.get(e.game_id)!.edition, quantity: e.quantity })),
    }));
    if (game!.status !== 'eligible' && owned.length === 0) {
      return reply.code(404).send({ error: 'card_not_found' });
    }
    const { rows: platforms } = await db.execute<{ name: string }>(sql`
      select p.name from game_platforms gp join platforms p on p.id = gp.platform_id
      where gp.game_id = ${view.gameId} and p.is_official order by p.id
    `);

    // Description en français (lot 9) ; sinon l'anglais, traduit en arrière-plan pour la suite.
    const translation = (await settings.flags()).FEATURE_TRANSLATION || req.user?.role === 'admin';
    const [fr] = translation
      ? await db
          .select({ summary: gameTranslations.summary })
          .from(gameTranslations)
          .where(and(eq(gameTranslations.gameId, view.gameId), eq(gameTranslations.lang, 'fr')))
      : [];
    if (translation && !fr && game!.summary && process.env.LIBRETRANSLATE_URL) {
      void translateGames(db, {
        url: process.env.LIBRETRANSLATE_URL,
        scope: 'all',
        limit: 1,
        gameIds: [view.gameId],
      }).catch((err: unknown) => app.log.warn(err, 'traduction à la demande'));
    }
    return {
      ...view,
      summary: fr?.summary ?? game!.summary,
      summaryLang: fr ? 'fr' : 'en',
      developer: game!.developer,
      platforms: platforms.map((p) => p.name),
      // Attribution et lien vers la fiche IGDB (spec §20.2).
      igdbUrl: `https://www.igdb.com/games/${game!.slug}`,
      owned: ownedWithEditions,
      looks,
      version: season ? season.code : 'classic',
      versions,
      /** Taux par carte du pack de cette version (`null` : pack standard). */
      odds,
      /**
       * Découverte = au moins un exemplaire possédé (les lignes user_cards ne sont jamais
       * supprimées). Sans découverte, le front n'affiche que le dos standard (spec §24.4).
       */
      discovered: ownedHere.length > 0,
    };
  });
};

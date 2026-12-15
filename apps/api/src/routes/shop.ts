import { and, eq, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { packTypes, users, type Db, type Settings } from '@pixpedia/db';
import {
  EXTRA_STANDARD_PACK_SHARDS,
  addParisDays,
  featuredPacks,
  startOfParisDay,
  startOfParisWeek,
  perCardSlots,
  shopWeek,
  RARITY_KEYS,
  effectiveSlotOdds,
  guaranteedSlotOdds,
  packOddsSchema,
  type Rarity,
  type SlotOdds,
  SUBSCRIBER_PACK_CODE,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { sendInvalid } from '../errors';
import { buyBoundShopOffer, listBoundShop } from '../services/bound-shop';
import { economyRules } from '../services/economy';
import { featureFor } from '../services/feature-access';
import { trackMissionsNow } from '../services/missions';
import { currentRotation } from '../services/shop-rotation';
import { seasonContext } from '../services/season';
import { SEASON_PACK_CODE } from '../services/season-pack';
import { COLLECTION_PACK_CODE } from '../services/collection-pack';
import { COMBAT_PACK_CODE } from '../services/combat-pack';

const packParams = z.object({ id: z.coerce.number().int().positive() });

/**
 * Boutique d'éclats (spec §5.5) : tous les packs de set actifs, avec la progression du joueur
 * dans chaque set et les packs « À la une » de la semaine. Achat : `POST /packs/open`
 * (payé en éclats, jamais en éclats liés ; cartes libres).
 */
export const shopRoutes: FastifyPluginAsync<{
  db: Db;
  now?: () => Date;
  settings?: Settings;
}> = async (app, { db, now = () => new Date(), settings }) => {
  /** Boutique d'éclats liés (15/12, `FEATURE_BOUND_SHOP`) : objets de profil fixes. */
  if (settings) {
    app.get('/shop/bound', { preHandler: requireUser }, async (req) =>
      listBoundShop(db, settings, req.user!.id),
    );
    app.post(
      '/shop/bound/:code',
      { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
      async (req, reply) => {
        const params = z
          .object({ code: z.string().regex(/^[a-z0-9-]{2,40}$/) })
          .safeParse(req.params);
        if (!params.success) return sendInvalid(reply, params.error);
        return buyBoundShopOffer(db, settings, req.user!.id, params.data.code, now());
      },
    );
  }

  app.get('/shop', async (req) => {
    const userId = req.user?.id ?? 0;
    // Mission « découverte » : faire un tour dans la boutique.
    if (req.user && settings) {
      await trackMissionsNow(
        db,
        userId,
        [{ type: 'shop_viewed' }],
        await economyRules(settings, db, now()),
        now(),
      );
    }
    const { rows } = await db.execute<{
      id: number;
      code: string;
      name: string;
      category: string;
      cost: number;
      size: number;
      set_type: string;
      set_key: string;
      set_name: string;
      total: number;
      owned: number;
    }>(sql`
      with s as (
        select * from sets where series_id = (select id from series order by id desc limit 1)
      ),
      oc as (
        select sc.set_id, count(distinct sc.card_id)::int as n
        from user_cards uc join set_cards sc on sc.card_id = uc.card_id
        join s on s.id = sc.set_id
        where uc.user_id = ${userId} and uc.season_id is null
        group by sc.set_id
      )
      select p.id, p.code, p.name, p.category, p.cost, p.size,
             s.type as set_type, s.key as set_key, s.name as set_name, s.total,
             coalesce(oc.n, 0)::int as owned
      from pack_types p
      join s on s.type = p.filter->'set'->>'type' and s.key = p.filter->'set'->>'key'
      left join oc on oc.set_id = s.id
      where p.is_active and p.filter ? 'set'
      order by p.size desc, p.name
    `);
    const [user] = req.user
      ? await db.select({ shards: users.shards }).from(users).where(eq(users.id, req.user.id))
      : [];
    // Boutique en rotation (01/11) : packs de la semaine et du jour, prix remisés.
    const rules = settings ? await economyRules(settings, db, now()) : null;
    const rotation =
      rules && settings && (await featureFor(db, settings, req.user?.id, 'FEATURE_SHOP_ROTATION'))
        ? await currentRotation(db, rules, now())
        : null;
    return {
      shards: user?.shards ?? 0,
      extraStandardPackShards: EXTRA_STANDARD_PACK_SHARDS,
      rotation: rotation && {
        weekly: rotation.weekly,
        daily: rotation.daily.map((d) => ({ ...d, cost: rotation.dailyCost[d.code] })),
        // Prochain renouvellement : minuit, et le lundi suivant (heure de Paris).
        dayEndsAt: startOfParisDay(addParisDays(now(), 1)).toISOString(),
        weekEndsAt: addParisDays(startOfParisWeek(now()), 7).toISOString(),
      },
      featured: featuredPacks(
        rows.map((r) => r.code),
        shopWeek(now()),
      ),
      packs: rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        category: r.category,
        cost: r.cost,
        size: r.size,
        set: { type: r.set_type, key: r.set_key, name: r.set_name, total: r.total, owned: r.owned },
      })),
    };
  });

  /** Un type de pack (nom, taux de drop) : l'écran d'ouverture n'a pas à charger tout le catalogue. */
  app.get('/packs/:id', async (req, reply) => {
    const parsed = packParams.safeParse(req.params);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const [type] = await db
      .select({
        id: packTypes.id,
        code: packTypes.code,
        name: packTypes.name,
        cost: packTypes.cost,
        odds: packTypes.odds,
        finishOdds: packTypes.finishOdds,
        bindsCards: packTypes.bindsCards,
        filter: packTypes.filter,
      })
      .from(packTypes)
      .where(
        and(
          eq(packTypes.id, parsed.data.id),
          or(
            eq(packTypes.isActive, true),
            eq(packTypes.code, SEASON_PACK_CODE),
            eq(packTypes.code, COLLECTION_PACK_CODE),
            eq(packTypes.code, COMBAT_PACK_CODE),
            eq(packTypes.code, SUBSCRIBER_PACK_CODE),
          ),
        ),
      );
    if (!type) return reply.code(404).send({ error: 'pack_type_not_found' });
    const { filter, ...base } = type;
    // Audit A3 : la fiche publie les taux réellement tirés, pas seulement ceux de la ligne.
    const setFilter = (filter as { set?: { type: string; key: string } }).set;
    if (setFilter) {
      // Pack de set : une rareté absente du set retombe sur la rareté de repli du tirage.
      const { rows } = await db.execute<{ rarity: Rarity; n: number }>(sql`
        select d.rarity, d.n from sets s join set_draw_counts d on d.set_id = s.id
        where s.type = ${setFilter.type} and s.key = ${setFilter.key}
          and s.series_id = (select id from series order by id desc limit 1)
      `);
      const present = new Set(rows.filter((r) => r.n > 0).map((r) => r.rarity));
      const available = (r: Rarity) => present.has(r);
      return {
        ...base,
        odds: effectiveSlotOdds(packOddsSchema.parse(type.odds), available),
        missingRarities: RARITY_KEYS.filter((r) => !available(r)),
      };
    }
    if (settings && (type.code === COMBAT_PACK_CODE || type.code === COLLECTION_PACK_CODE)) {
      // Packs tirés par drawStandardCards : dernier emplacement garanti (Combo ou mieux).
      const eco = await settings.economy(null);
      const odds =
        type.code === COMBAT_PACK_CODE
          ? guaranteedSlotOdds(
              eco.combatPack.odds as SlotOdds,
              eco.combatPack.size,
              eco.combatPack.guaranteedRarity,
            )
          : guaranteedSlotOdds(
              eco['classicPack.odds'] as SlotOdds,
              eco.collectionPack.size,
              eco.collectionPack.guaranteedRarity,
            );
      return { ...base, odds };
    }
    // Pack abonné Pixpedia+ (hors boutique) : taux du pack de base sur `dailyPackCards` cartes,
    // tirés par drawStandardCards (garantie Starter, donc sans effet).
    if (settings && type.code === SUBSCRIBER_PACK_CODE) {
      const eco = await settings.economy(null);
      return {
        ...base,
        odds: guaranteedSlotOdds(
          eco['classicPack.odds'] as SlotOdds,
          eco.subscription.dailyPackCards,
          'starter',
        ),
      };
    }
    // Pack de saison : hors boutique, taux de la saison en cours (`seasonPack.odds`).
    if (type.code === SEASON_PACK_CODE) {
      const ctx = settings ? await seasonContext(db, settings, now()) : null;
      if (!ctx) return reply.code(404).send({ error: 'pack_type_not_found' });
      return {
        ...base,
        name: `Pack de saison ${ctx.season.code}`,
        odds: perCardSlots(ctx.eco['seasonPack.odds']),
        season: {
          code: ctx.season.code,
          number: ctx.season.number,
          name: ctx.season.name,
          theme: ctx.season.themeSlug,
          cards: (
            await db.execute<{ n: number }>(
              sql`select count(*)::int as n from season_cards where season_id = ${ctx.season.id}`,
            )
          ).rows[0]!.n,
        },
      };
    }
    return base;
  });
};

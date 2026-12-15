import { REFERRAL_PACK_CODE, WELCOME_PACK_CODE } from '../services/referral-pack';
import { CLAN_PACK_CODE } from '../services/clan-pack';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import {
  packTypes,
  seasonPacksDaily,
  userSeasons,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { SUBSCRIBER_PACK_CODE, parisDayKey, seasonDailyStock } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { COLLECTION_PACK_CODE } from '../services/collection-pack';
import { COMBAT_PACK_CODE } from '../services/combat-pack';
import { seasonContext } from '../services/season';
import { SEASON_PACK_CODE } from '../services/season-pack';
import { subscriberPackStatus } from '../services/subscription';

/**
 * « Tous les packs » de l'accueil : les stocks autres que le pack standard (déjà dans `/me`),
 * en lecture seule. Chaque stock n'apparaît que si son lot est ouvert (les admins voient tout,
 * comme les routes des lots).
 */
export const stockRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  app.get('/me/pack-stock', { preHandler: requireUser }, async (req) => {
    const userId = req.user!.id;
    const admin = req.user!.role === 'admin';
    const flags = await settings.flags();
    const t = now();
    const types = await db.select({ id: packTypes.id, code: packTypes.code }).from(packTypes);
    const typeId = (code: string) => types.find((x) => x.code === code)?.id ?? null;

    // Packs de saison : ceux du jour (créneaux arrivés) et les bonus.
    let season = null as null | {
      packTypeId: number | null;
      code: string;
      name: string;
      theme: string | null;
      available: number;
      bonus: number;
    };
    const ctx = flags.FEATURE_SEASONS || admin ? await seasonContext(db, settings, t) : null;
    if (ctx?.playing) {
      const [daily] = await db
        .select({ opened: seasonPacksDaily.opened })
        .from(seasonPacksDaily)
        .where(
          and(
            eq(seasonPacksDaily.userId, userId),
            eq(seasonPacksDaily.seasonId, ctx.season.id),
            eq(seasonPacksDaily.day, parisDayKey(t)),
          ),
        );
      const [progress] = await db
        .select({ bonus: userSeasons.bonusPacks })
        .from(userSeasons)
        .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, ctx.season.id)));
      const stock = seasonDailyStock(
        ctx.eco['seasonPack.hours'],
        ctx.season,
        daily?.opened ?? 0,
        t,
      );
      season = {
        packTypeId: typeId(SEASON_PACK_CODE),
        code: ctx.season.code,
        name: ctx.season.name,
        theme: ctx.season.themeSlug,
        available: stock.available,
        bonus: progress?.bonus ?? 0,
      };
    }
    const { rows: coll } = await db.execute<{ n: number }>(sql`
      select coalesce(sum(collection_packs), 0)::int as n from user_seasons where user_id = ${userId}
    `);
    const [user] = await db
      .select({
        combat: users.combatPacks,
        clan: users.clanPacks,
        referral: users.referralPacks,
        welcome: users.welcomePacks,
      })
      .from(users)
      .where(eq(users.id, userId));
    // Pack abonné Pixpedia+ : 4 par jour, 3 h entre deux (15/12) ; lot fermé = admins seulement.
    // Un seul à la fois (l'écart de 3 h empêche d'en ouvrir deux d'affilée).
    const subscriberSlot = await subscriberPackStatus(db, settings, userId, t);
    const subscriber = subscriberSlot?.available
      ? { packTypeId: typeId(SUBSCRIBER_PACK_CODE), count: 1 }
      : null;
    return {
      season,
      subscriber,
      collection:
        coll[0]!.n > 0 ? { packTypeId: typeId(COLLECTION_PACK_CODE), count: coll[0]!.n } : null,
      combat:
        (user?.combat ?? 0) > 0 && (flags.FEATURE_DUEL || admin)
          ? { packTypeId: typeId(COMBAT_PACK_CODE), count: user!.combat }
          : null,
      referral:
        (user?.referral ?? 0) > 0
          ? { packTypeId: typeId(REFERRAL_PACK_CODE), count: user!.referral }
          : null,
      welcome:
        (user?.welcome ?? 0) > 0
          ? { packTypeId: typeId(WELCOME_PACK_CODE), count: user!.welcome }
          : null,
      clan:
        (user?.clan ?? 0) > 0 && (flags.FEATURE_COMMUNITY || admin)
          ? { packTypeId: typeId(CLAN_PACK_CODE), count: user!.clan }
          : null,
    };
  });
};

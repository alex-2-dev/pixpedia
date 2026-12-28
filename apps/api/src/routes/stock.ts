import { REFERRAL_PACK_CODE, WELCOME_PACK_CODE } from '../services/referral-pack';
import { CLAN_PACK_CODE } from '../services/clan-pack';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import {
  packTypes,
  seasonCards,
  seasonPacksDaily,
  userSeasons,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  SUBSCRIBER_PACK_CODE,
  parisDayKey,
  seasonDailyStock,
  type FeatureFlag,
  type PackSlot,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { COLLECTION_PACK_CODE } from '../services/collection-pack';
import { COMBAT_PACK_CODE } from '../services/combat-pack';
import { EVENT_PACK_CODE, eventPackSlots } from '../services/event-pack';
import { seasonContext } from '../services/season';
import { SEASON_PACK_CODE } from '../services/season-pack';
import { subscriberPackStatus } from '../services/subscription';

/**
 * « Tous les packs » de l'accueil : les types de packs du joueur autres que le pack standard (déjà
 * dans `/me`), en lecture seule. Un type dont le lot est ouvert est listé même à 0 (carousel : le
 * délai ou la façon de l'obtenir) ; les admins voient tout, comme les routes des lots. Rien ici
 * ne donne le droit d'ouvrir : chaque ouverture refait ses contrôles dans sa transaction.
 */
export const stockRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  app.get(
    '/me/pack-stock',
    { preHandler: requireUser },
    async (req): Promise<{ packs: PackSlot[] }> => {
      const userId = req.user!.id;
      const flags = await settings.flags();
      const open = (flag: FeatureFlag) => flags[flag] || req.user!.role === 'admin';
      const t = now();
      const types = await db
        .select({ id: packTypes.id, code: packTypes.code, name: packTypes.name })
        .from(packTypes)
        .where(sql`not (${packTypes.filter} ? 'set')`);
      const packs: PackSlot[] = [];
      const add = (code: string, slot: Partial<PackSlot> & { count: number }) => {
        const type = types.find((x) => x.code === code);
        if (!type) return;
        packs.push({
          key: code,
          code,
          packTypeId: type.id,
          name: type.name,
          nextAt: null,
          ...slot,
        });
      };

      // Packs de saison : ceux du jour (créneaux arrivés) et les bonus.
      const ctx = await seasonContext(db, settings, t);
      if (ctx?.playing) {
        const { season } = ctx;
        const [daily] = await db
          .select({ opened: seasonPacksDaily.opened })
          .from(seasonPacksDaily)
          .where(
            and(
              eq(seasonPacksDaily.userId, userId),
              eq(seasonPacksDaily.seasonId, season.id),
              eq(seasonPacksDaily.day, parisDayKey(t)),
            ),
          );
        const [progress] = await db
          .select({ bonus: userSeasons.bonusPacks })
          .from(userSeasons)
          .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, season.id)));
        const stock = seasonDailyStock(ctx.eco['seasonPack.hours'], season, daily?.opened ?? 0, t);
        const bonus = progress?.bonus ?? 0;
        add(SEASON_PACK_CODE, {
          name: `Pack de saison ${season.code}`,
          count: stock.available + bonus,
          bonus,
          nextAt: stock.nextAt?.toISOString() ?? null,
          season: {
            code: season.code,
            number: season.number,
            name: season.name,
            theme: season.themeSlug ?? undefined,
            cards: await db.$count(seasonCards, eq(seasonCards.seasonId, season.id)),
          },
        });
      }

      // Packs du jour de chaque événement en cours.
      if (open('FEATURE_EVENTS')) {
        for (const { event, slot } of await eventPackSlots(db, userId, t)) {
          add(EVENT_PACK_CODE, {
            key: `event:${event.code}`,
            name: event.name,
            event: event.code,
            count: slot.left,
            nextAt: slot.nextAt?.toISOString() ?? null,
          });
        }
      }

      const [user] = await db
        .select({
          combat: users.combatPacks,
          clan: users.clanPacks,
          referral: users.referralPacks,
          welcome: users.welcomePacks,
        })
        .from(users)
        .where(eq(users.id, userId));
      if (open('FEATURE_DUEL')) add(COMBAT_PACK_CODE, { count: user?.combat ?? 0 });

      const { rows: coll } = await db.execute<{ n: number }>(sql`
        select coalesce(sum(collection_packs), 0)::int as n from user_seasons where user_id = ${userId}
      `);
      if (coll[0]!.n > 0 || open('FEATURE_SEASON_REWARDS'))
        add(COLLECTION_PACK_CODE, { count: coll[0]!.n });

      // Pack abonné Pixpedia+ : 4 par jour, 3 h entre deux (15/12), donc un seul à la fois.
      if (open('FEATURE_SUBSCRIBER_PACK')) {
        const slot = await subscriberPackStatus(db, settings, userId, t);
        add(SUBSCRIBER_PACK_CODE, {
          count: slot?.available ? 1 : 0,
          nextAt: slot?.nextAt?.toISOString() ?? null,
        });
      }
      if (open('FEATURE_COMMUNITY')) add(CLAN_PACK_CODE, { count: user?.clan ?? 0 });
      if ((user?.referral ?? 0) > 0 || open('FEATURE_REFERRAL'))
        add(REFERRAL_PACK_CODE, { count: user?.referral ?? 0 });
      // Offert une seule fois par le parrain : jamais affiché à 0.
      if ((user?.welcome ?? 0) > 0) add(WELCOME_PACK_CODE, { count: user!.welcome });
      return { packs };
    },
  );
};

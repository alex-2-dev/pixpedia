import { and, eq, sql } from 'drizzle-orm';
import {
  enqueueBotEvent,
  events,
  packNoticeState,
  pushSubscriptions,
  seasonPacksDaily,
  userSeasons,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  computePackStock,
  mergeNoticeKeys,
  packNoticeMessage,
  parisDayKey,
  seasonDailyStock,
  shouldSendPackNotice,
  startOfParisDay,
  type PackNoticeItem,
} from '@pixpedia/shared';
import { economyRules } from './economy';
import { EVENT_PACK_CODE } from './event-pack';
import { configOf } from './event-planner';
import { featureFor } from './feature-access';
import type { PackConfig } from './open-pack';
import { pushToUser, type PushGateway } from './push';
import { packMaxFor } from './retention';
import { seasonContext } from './season';
import { subscriberPackStatus } from './subscription';

export interface PackNoticeDeps {
  db: Db;
  settings: Settings;
  pack: PackConfig;
  now: () => Date;
}

/**
 * Packs qui attendent un joueur : stock classique plein (les suivants seraient perdus), pack de
 * saison, pack VIP et packs des événements en cours. Lecture seule.
 */
export async function waitingPacks(
  deps: PackNoticeDeps,
  userId: number,
): Promise<PackNoticeItem[]> {
  const { db, settings, pack } = deps;
  const now = deps.now();
  const day = parisDayKey(now);
  const [user] = await db
    .select({
      available: users.packsAvailable,
      updatedAt: users.packsUpdatedAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return [];
  const out: PackNoticeItem[] = [];

  const rules = await economyRules(settings, db, now);
  const max = await packMaxFor(db, userId, pack.max, rules, now);
  const stock = computePackStock(user, now, { ...pack, max });
  if (stock.available >= max) {
    // `packs_updated_at` change à chaque ouverture : un stock qui se remplit à nouveau est nouveau.
    out.push({
      kind: 'stock',
      key: `stock:${user.updatedAt.getTime()}`,
      count: stock.available,
      name: '',
      path: '/',
    });
  }

  const ctx = await seasonContext(db, settings, now);
  if (ctx?.playing) {
    const seasonId = ctx.season.id;
    const [daily] = await db
      .select({ opened: seasonPacksDaily.opened })
      .from(seasonPacksDaily)
      .where(
        and(
          eq(seasonPacksDaily.userId, userId),
          eq(seasonPacksDaily.seasonId, seasonId),
          eq(seasonPacksDaily.day, day),
        ),
      );
    const [progress] = await db
      .select({ bonus: userSeasons.bonusPacks })
      .from(userSeasons)
      .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, seasonId)));
    const s = seasonDailyStock(ctx.eco['seasonPack.hours'], ctx.season, daily?.opened ?? 0, now);
    const count = s.available + (progress?.bonus ?? 0);
    if (count > 0) {
      out.push({
        kind: 'season',
        key: `season:${ctx.season.code}:${day}:${s.arrived}`,
        count,
        name: ctx.season.name,
        path: '/saison',
      });
    }
  }

  const vip = await subscriberPackStatus(db, settings, userId, now);
  if (vip?.available) {
    out.push({
      kind: 'vip',
      key: `vip:${day}:${vip.usedToday}`,
      count: 1,
      name: '',
      path: '/abonnement',
    });
  }

  if (await featureFor(db, settings, userId, 'FEATURE_EVENTS')) {
    const active = await db
      .select()
      .from(events)
      .where(and(eq(events.status, 'active'), eq(events.type, 'thematic')));
    for (const e of active) {
      const cfg = configOf(e);
      // Mêmes conditions que l'ouverture (`openEventPack`).
      if (!cfg.pool) continue;
      if (now.getTime() - user.createdAt.getTime() < cfg.economy.accountAgeDays * 86_400_000)
        continue;
      const { rows } = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from pack_openings o
        join pack_types t on t.id = o.pack_type_id and t.code = ${EVENT_PACK_CODE}
        where o.user_id = ${userId} and o.opened_at >= ${startOfParisDay(now).toISOString()}::timestamptz
          and exists (select 1 from jsonb_array_elements(o.cards) x where x ->> 'eventId' = ${String(e.id)})
      `);
      const left = cfg.pool.dailyPacks - rows[0]!.n;
      if (left > 0) {
        out.push({
          kind: 'event',
          key: `event:${e.code}:${day}`,
          count: left,
          name: e.name,
          path: `/evenements/${encodeURIComponent(e.code)}`,
        });
      }
    }
  }
  return out;
}

async function stateOf(db: Db, userId: number) {
  const [row] = await db.select().from(packNoticeState).where(eq(packNoticeState.userId, userId));
  return row ?? null;
}

/** Pop-up du jeu : ce qui attend, et s'il y a du nouveau depuis le dernier pop-up. */
export async function packNoticeView(deps: PackNoticeDeps, userId: number) {
  if (!(await featureFor(deps.db, deps.settings, userId, 'FEATURE_PACK_ALERTS')))
    return { items: [], fresh: false };
  const items = await waitingPacks(deps, userId);
  const shown = (await stateOf(deps.db, userId))?.shownKeys ?? [];
  return { items, fresh: items.some((i) => !shown.includes(i.key)) };
}

/** Pop-up montré : il ne revient pas, et rien ne part sur le téléphone pour ces packs-là. */
export async function markPackNoticesShown(deps: PackNoticeDeps, userId: number, keys: string[]) {
  const items = (await waitingPacks(deps, userId)).filter((i) => keys.includes(i.key));
  if (!items.length) return;
  await deps.db.transaction(async (tx) => {
    await tx.insert(packNoticeState).values({ userId }).onConflictDoNothing();
    const [s] = await tx
      .select()
      .from(packNoticeState)
      .where(eq(packNoticeState.userId, userId))
      .for('update');
    await tx
      .update(packNoticeState)
      .set({
        shownKeys: mergeNoticeKeys(s!.shownKeys, items),
        sentKeys: mergeNoticeKeys(s!.sentKeys, items),
      })
      .where(eq(packNoticeState.userId, userId));
  });
}

/**
 * Alertes hors du jeu (job `pack-notices`, toutes les 10 minutes) : un message regroupé par
 * joueur, sur ses appareils et en message privé Discord (rappels activés, compte principal).
 * L'état est écrit avant l'envoi : une panne fait perdre une alerte, jamais un doublon.
 */
export async function sendPackNotices(deps: PackNoticeDeps, gateway: PushGateway | null) {
  const { db, settings } = deps;
  const now = deps.now();
  const day = parisDayKey(now);
  const rule = (await settings.economy(null)).packNotices;
  const { rows } = await db.execute<{ id: number; discord_id: string | null; devices: number }>(sql`
    select u.id, d.discord_id,
           (select count(*)::int from push_subscriptions p where p.user_id = u.id) as devices
    from users u
    left join lateral (
      select a.discord_id from discord_links l
      join discord_accounts a on a.discord_id = l.discord_id and a.dm_season_reminder
      where l.user_id = u.id and l.is_primary limit 1
    ) d on true
    where u.banned_at is null
      and (d.discord_id is not null or exists (select 1 from push_subscriptions p where p.user_id = u.id))
    order by u.id
  `);
  const out = { players: 0, devices: 0, discord: 0 };
  for (const r of rows) {
    const devices = gateway ? r.devices : 0;
    if (!devices && !r.discord_id) continue;
    if (!(await featureFor(db, settings, r.id, 'FEATURE_PACK_ALERTS'))) continue;
    const items = await waitingPacks(deps, r.id);
    const message = packNoticeMessage(items);
    if (!message) continue;
    const claimed = await db.transaction(async (tx) => {
      await tx.insert(packNoticeState).values({ userId: r.id }).onConflictDoNothing();
      const [s] = await tx
        .select()
        .from(packNoticeState)
        .where(eq(packNoticeState.userId, r.id))
        .for('update');
      const sentToday = s!.day === day ? s!.sentToday : 0;
      if (
        !shouldSendPackNotice({
          items,
          sentKeys: s!.sentKeys,
          sentToday,
          lastSentAt: s!.lastSentAt,
          now,
          rule,
        })
      )
        return false;
      await tx
        .update(packNoticeState)
        .set({
          sentKeys: mergeNoticeKeys(s!.sentKeys, items),
          day,
          sentToday: sentToday + 1,
          lastSentAt: now,
        })
        .where(eq(packNoticeState.userId, r.id));
      if (r.discord_id) {
        await enqueueBotEvent(tx, 'pack_notice', { discordId: r.discord_id, ...message }, now);
      }
      return true;
    });
    if (!claimed) continue;
    out.players++;
    if (r.discord_id) out.discord++;
    if (gateway && devices) {
      const targets = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, r.id));
      out.devices += await pushToUser(db, gateway, targets, message);
    }
  }
  return out;
}

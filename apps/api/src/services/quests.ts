import { sql } from 'drizzle-orm';
import type { Db, Settings } from '@pixpedia/db';
import {
  ACCOUNT_QUESTS,
  ACCOUNT_QUESTS_BY_CODE,
  QUEST_CATEGORY_LABELS,
  accountLevel,
  accountQuestValue,
  seasonQuestKey,
  seasonWeek,
  type QuestStats,
  type SeasonQuest,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { addSeasonXp, ensureUserSeason, seasonContext, type SeasonContext } from './season';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Quêtes et XP de compte (retours D3, D4) : progression calculée depuis les données du jeu,
 * récompense réclamée une seule fois (`user_quests`, clé primaire). Quêtes Discord : compte
 * principal du groupe seulement, `/profil` noté par l'API interne (`markProfileUsed`).
 */

/** XP de compte, dans la transaction de l'action (mission, quête). */
export async function addAccountXp(tx: Tx, userId: number, amount: number) {
  if (amount <= 0) return;
  await tx.execute(sql`update users set account_xp = account_xp + ${amount} where id = ${userId}`);
}

/** Niveau de compte d'un joueur (profil, bot). */
export async function accountLevelOf(db: Pick<Db, 'execute'>, settings: Settings, userId: number) {
  const { rows } = await db.execute<{ account_xp: number }>(
    sql`select account_xp from users where id = ${userId}`,
  );
  const xp = Number(rows[0]?.account_xp ?? 0);
  return accountLevel(xp, (await settings.economy(null))['account.xp']);
}

/** Quête « utiliser /profil » : le bot a servi `/profil` à ce membre Discord. */
export async function markProfileUsed(db: Db, discordId: string, now: Date) {
  await db.execute(sql`
    update discord_links set profile_used_at = ${now.toISOString()}::timestamptz
    where discord_id = ${discordId} and profile_used_at is null
  `);
}

export async function questStats(db: Pick<Db, 'execute'>, userId: number): Promise<QuestStats> {
  const { rows } = await db.execute<Record<keyof QuestStats, number>>(sql`
    with grp as (
      select l2.user_id, l1.discord_id from discord_links l1
      join discord_links l2 on l2.discord_id = l1.discord_id where l1.user_id = ${userId}
    )
    select
      (select count(*)::int from pack_openings where user_id = ${userId}) as packs,
      (select (tutorial_duel_done_at is not null)::int from users where id = ${userId}) as "tutorialDone",
      (select count(*)::int from duels d where d.status = 'over' and d.mode <> 'tutorial'
         and ((d.p0 = ${userId} and d.winner = 0) or (d.p1 = ${userId} and d.winner = 1))) as "duelWins",
      (select coalesce(sum((result->>'copies')::int), 0)::int from recycle_requests
         where user_id = ${userId}) as recycled,
      (select count(*)::int from forge_log where user_id = ${userId}) as forged,
      (select count(*)::int from wishlist where user_id = ${userId}) as wishlist,
      (select count(*)::int from friendships where status = 'accepted'
         and (user_low = ${userId} or user_high = ${userId})) as friends,
      (select (count(*) > 0)::int from clan_members where user_id = ${userId}) as "inClan",
      (select count(*)::int from trades where status = 'accepted'
         and (from_user = ${userId} or to_user = ${userId})) as trades,
      (select count(*)::int from user_missions where user_id = ${userId}
         and completed_at is not null) as missions,
      (select count(distinct card_id)::int from user_cards where user_id = ${userId}
         and season_id is null) as cards,
      (select coalesce(sum(packs_opened), 0)::int from user_seasons where user_id = ${userId}) as "seasonPacks",
      (select (count(*) > 0)::int from discord_links where user_id = ${userId} and is_primary) as "discordPrimary",
      (select (count(*) > 0)::int from discord_links where user_id = ${userId} and is_primary
         and profile_used_at is not null) as "discordProfile",
      (select (count(*) > 0)::int from event_predictions
         where user_id in (select user_id from grp)) as "discordPrediction",
      (select (count(*) > 0)::int from feedback f where f.status = 'done'
         and (f.user_id in (select user_id from grp)
           or f.discord_user_id in (select discord_id from grp))) as "discordBug"
  `);
  const r = rows[0]!;
  return Object.fromEntries(
    Object.entries(r).map(([k, v]) => [k, Number(v ?? 0)]),
  ) as unknown as QuestStats;
}

/** Valeur de chaque mesure des quêtes de saison, depuis le début de la saison. */
export async function seasonQuestStats(
  db: Pick<Db, 'execute'>,
  userId: number,
  ctx: SeasonContext,
  quests: readonly SeasonQuest[],
): Promise<Map<string, number>> {
  const sid = ctx.season.id;
  const from = ctx.season.startsAt.toISOString();
  const to = (ctx.season.endsAt ?? new Date('2999-01-01')).toISOString();
  const out = new Map<string, number>();
  const one = async (query: ReturnType<typeof sql>) =>
    Number((await db.execute<{ n: number }>(query)).rows[0]?.n ?? 0);
  const won = sql`d.status = 'over' and d.mode <> 'tutorial'
    and ((d.p0 = ${userId} and d.winner = 0) or (d.p1 = ${userId} and d.winner = 1))
    and d.ended_at >= ${from}::timestamptz and d.ended_at < ${to}::timestamptz`;
  for (const q of quests) {
    const key = seasonQuestKey(q);
    if (out.has(key)) continue;
    let n = 0;
    switch (q.metric) {
      case 'season_packs':
        n = await one(sql`select packs_opened as n from user_seasons
          where user_id = ${userId} and season_id = ${sid}`);
        break;
      case 'pass_tier':
        n = await one(sql`select tier as n from user_seasons
          where user_id = ${userId} and season_id = ${sid}`);
        break;
      case 'packs':
        n = await one(sql`select count(*)::int as n from pack_openings where user_id = ${userId}
          and opened_at >= ${from}::timestamptz and opened_at < ${to}::timestamptz`);
        break;
      case 'own_years':
        n = await one(sql`select count(distinct c.game_id)::int as n from user_cards uc
          join cards c on c.id = uc.card_id join games g on g.id = c.game_id
          where uc.user_id = ${userId}
            and extract(year from g.first_release_date) between ${q.from!} and ${q.to!}`);
        break;
      case 'own_family':
        n = await one(sql`select count(distinct uc.card_id)::int as n from user_cards uc
          join cards c on c.id = uc.card_id where uc.user_id = ${userId} and c.family = ${q.family!}`);
        break;
      case 'album':
        n = await one(sql`select count(distinct card_id)::int as n from user_cards
          where user_id = ${userId} and season_id = ${sid}`);
        break;
      case 'duel_wins':
        n = await one(sql`select count(*)::int as n from duels d where ${won}`);
        break;
      case 'duel_wins_years':
        // Toutes les cartes posées par le joueur sortent entre les deux années.
        n = await one(sql`select count(*)::int as n from duels d where ${won}
          and exists (select 1 from duel_turns t, jsonb_array_elements(t.events) e
            where t.duel_id = d.id and e->>'type' = 'pose'
              and (e->>'side')::int = case when d.p0 = ${userId} then 0 else 1 end)
          and not exists (select 1 from duel_turns t, jsonb_array_elements(t.events) e
            join cards c on c.id = (e->>'cardId')::int join games g on g.id = c.game_id
            where t.duel_id = d.id and e->>'type' = 'pose'
              and (e->>'side')::int = case when d.p0 = ${userId} then 0 else 1 end
              and (g.first_release_date is null
                or extract(year from g.first_release_date) not between ${q.from!} and ${q.to!}))`);
        break;
      case 'recycled':
        n = await one(sql`select coalesce(sum((result->>'copies')::int), 0)::int as n
          from recycle_requests where user_id = ${userId}
            and created_at >= ${from}::timestamptz and created_at < ${to}::timestamptz`);
        break;
      case 'forged':
        n = await one(sql`select count(*)::int as n from forge_log where user_id = ${userId}
          and created_at >= ${from}::timestamptz and created_at < ${to}::timestamptz`);
        break;
      case 'missions':
        n = await one(sql`select count(*)::int as n from user_missions where user_id = ${userId}
          and completed_at >= ${from}::timestamptz and completed_at < ${to}::timestamptz`);
        break;
      case 'predictions':
        n = await one(sql`select count(*)::int as n from event_predictions where user_id = ${userId}
          and created_at >= ${from}::timestamptz and created_at < ${to}::timestamptz`);
        break;
      case 'trades':
        n = await one(sql`select count(*)::int as n from trades where status = 'accepted'
          and (from_user = ${userId} or to_user = ${userId})
          and decided_at >= ${from}::timestamptz and decided_at < ${to}::timestamptz`);
        break;
    }
    out.set(key, n);
  }
  return out;
}

async function claimed(db: Pick<Db, 'execute'>, userId: number, seasonId: number) {
  const { rows } = await db.execute<{ code: string; claimed_at: Date }>(
    sql`select code, claimed_at from user_quests where user_id = ${userId} and season_id = ${seasonId}`,
  );
  return new Map(rows.map((r) => [r.code, r.claimed_at]));
}

/** Page Quêtes : niveau de compte, quêtes de compte, chaîne de la saison en cours. */
export async function questsView(db: Db, settings: Settings, userId: number, now: Date) {
  const eco = await settings.economy(null);
  const stats = await questStats(db, userId);
  const done = await claimed(db, userId, 0);
  const xpOf = eco['quests.accountXp'];
  const account = ACCOUNT_QUESTS.map((q) => {
    const value = accountQuestValue(q, stats);
    return {
      code: q.code,
      category: q.category,
      categoryLabel: QUEST_CATEGORY_LABELS[q.category],
      label: q.label,
      to: q.to ?? null,
      target: q.target,
      progress: Math.min(value, q.target),
      xp: xpOf[q.code] ?? q.xp,
      done: value >= q.target,
      claimedAt: done.get(q.code) ?? null,
      /** Quête Discord sur un compte secondaire : elle se fait sur le principal. */
      secondary: q.category === 'discord' && !stats.discordPrimary,
    };
  });
  const ctx = await seasonContext(db, settings, now);
  let season = null;
  if (ctx) {
    const week = seasonWeek(ctx.season.startsAt, now);
    const list = ctx.eco['quests.season'];
    const values = await seasonQuestStats(
      db,
      userId,
      ctx,
      list.filter((q) => q.week <= week),
    );
    const got = await claimed(db, userId, ctx.season.id);
    season = {
      code: ctx.season.code,
      name: ctx.season.name,
      week,
      playing: ctx.playing,
      totalWeeks: Math.max(0, ...list.map((q) => q.week)),
      quests: list.map((q) => {
        const unlocked = q.week <= week;
        const value = unlocked ? (values.get(seasonQuestKey(q)) ?? 0) : 0;
        return {
          code: q.code,
          week: q.week,
          label: q.label,
          unlocked,
          target: q.target,
          progress: Math.min(value, q.target),
          passXp: q.passXp,
          tokens: q.tokens,
          done: unlocked && value >= q.target,
          claimedAt: got.get(q.code) ?? null,
        };
      }),
    };
  }
  return { level: await accountLevelOf(db, settings, userId), account, season };
}

/** Réclame une quête finie : XP de compte, ou XP de passe et jetons ; une seule fois. */
export async function claimQuest(
  db: Db,
  settings: Settings,
  userId: number,
  kind: 'account' | 'season',
  code: string,
  now: Date,
) {
  if (kind === 'account') {
    const q = ACCOUNT_QUESTS_BY_CODE.get(code);
    if (!q) throw new ApiError(404, 'quest_not_found');
    const stats = await questStats(db, userId);
    if (accountQuestValue(q, stats) < q.target) {
      throw new ApiError(
        409,
        q.category === 'discord' && !stats.discordPrimary ? 'quest_primary_only' : 'quest_not_done',
      );
    }
    const xp = (await settings.economy(null))['quests.accountXp'][code] ?? q.xp;
    await db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`
        insert into user_quests (user_id, season_id, code, account_xp, claimed_at)
        values (${userId}, 0, ${code}, ${xp}, ${now.toISOString()}::timestamptz)
        on conflict do nothing returning code
      `);
      if (!rows.length) throw new ApiError(409, 'quest_claimed');
      await addAccountXp(tx, userId, xp);
    });
    return { accountXp: xp };
  }
  const ctx = await seasonContext(db, settings, now);
  if (!ctx?.playing) throw new ApiError(409, 'season_not_playing');
  const q = ctx.eco['quests.season'].find((x) => x.code === code);
  if (!q) throw new ApiError(404, 'quest_not_found');
  if (q.week > seasonWeek(ctx.season.startsAt, now)) throw new ApiError(409, 'quest_locked');
  const value = (await seasonQuestStats(db, userId, ctx, [q])).get(seasonQuestKey(q)) ?? 0;
  if (value < q.target) throw new ApiError(409, 'quest_not_done');
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`
      insert into user_quests (user_id, season_id, code, pass_xp, tokens, claimed_at)
      values (${userId}, ${ctx.season.id}, ${code}, ${q.passXp}, ${q.tokens}, ${now.toISOString()}::timestamptz)
      on conflict do nothing returning code
    `);
    if (!rows.length) throw new ApiError(409, 'quest_claimed');
    if (q.tokens) {
      await ensureUserSeason(tx, userId, ctx.season.id);
      await tx.execute(sql`
        update user_seasons set tokens = tokens + ${q.tokens}
        where user_id = ${userId} and season_id = ${ctx.season.id}
      `);
    }
    await addSeasonXp(tx, userId, ctx, q.passXp, now);
  });
  return { passXp: q.passXp, tokens: q.tokens };
}

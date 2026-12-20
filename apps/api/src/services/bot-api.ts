import { and, eq, sql } from 'drizzle-orm';
import { wantsDropMention } from '@pixpedia/shared';
import { discordAccounts, discordLinks, users, type Db, type Settings } from '@pixpedia/db';
import {
  computePackStock,
  discordRoles,
  rankOf,
  seasonDailyStock,
  parisDayKey,
} from '@pixpedia/shared';
import { applyLooks, loadCardViews, loadSeasonVersions, withSeasonVersion } from '../cards';
import { accountLevelOf } from './quests';
import { economyRules } from './economy';
import { featureForTx } from './feature-access';
import { packMaxFor } from './retention';
import { ApiError } from '../errors';
import { nameMatches } from '../games';
import { publicProfile } from './community';
import { ratingOf } from './duel';
import { discordGroup, primaryLeft } from './linked-accounts';
import { seasonContext } from './season';
import { seasonLeaderboard } from './season-leaderboard';

/**
 * Données lues par le bot Discord (API interne, §25.3.4). **Lecture seule** : aucune fonction
 * de ce module n'ouvre de pack, n'échange ni ne dépense. Seuls le compte actif du bot et le
 * compte principal (mêmes règles que dans le jeu) s'écrivent, dans `routes/internal-discord.ts`.
 */

/** Groupe d'un Discord vu par le bot : comptes, principal, compte actif du bot. */
export async function botAccounts(db: Db, settings: Settings, discordId: string, now: Date) {
  const group = await discordGroup(db, discordId);
  if (!group) throw new ApiError(404, 'discord_not_linked');
  const usable = group.members.filter((m) => !m.banned);
  const primary = group.members.find((m) => m.isPrimary) ?? null;
  // Compte actif du bot : celui choisi par /switch, sinon le principal.
  const active =
    usable.find((m) => m.userId === group.account.botActiveUserId) ??
    usable.find((m) => m.isPrimary) ??
    usable[0] ??
    null;
  const left = await primaryLeft(db, settings, group.account, now);
  return {
    discordId,
    username: group.account.username,
    dmSeasonReminder: group.account.dmSeasonReminder,
    primaryChangesLeft: left === Infinity ? null : left,
    primaryUserId: primary?.userId ?? null,
    activeUserId: active?.userId ?? null,
    accounts: group.members.map((m) => ({
      userId: m.userId,
      username: m.username,
      isPrimary: m.isPrimary,
      banned: m.banned,
    })),
  };
}

/** `/switch` : compte actif du bot, indépendant du site. Le compte doit être dans le groupe. */
export async function setBotActive(db: Db, discordId: string, userId: number, now: Date) {
  const [m] = await db
    .select({ banned: sql<boolean>`${users.bannedAt} is not null` })
    .from(discordLinks)
    .innerJoin(users, eq(users.id, discordLinks.userId))
    .where(and(eq(discordLinks.discordId, discordId), eq(discordLinks.userId, userId)));
  if (!m) throw new ApiError(404, 'link_not_found');
  if (m.banned) throw new ApiError(409, 'account_banned');
  await db
    .update(discordAccounts)
    .set({ botActiveUserId: userId, updatedAt: now })
    .where(eq(discordAccounts.discordId, discordId));
}

async function usernameOf(db: Db, userId: number) {
  const [u] = await db
    .select({ username: users.username, banned: users.bannedAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!u || u.banned) throw new ApiError(404, 'player_not_found');
  return u.username;
}

/**
 * Carte de profil (`/profil`) : ce que voit un visiteur anonyme du site (la confidentialité du
 * profil s'applique), plus la saison en cours. `public` : le bot peut l'afficher à tous.
 */
export async function botProfile(db: Db, settings: Settings, userId: number, now: Date) {
  const username = await usernameOf(db, userId);
  const profile = await publicProfile(db, settings, null, username, now).catch((err) => {
    if (err instanceof ApiError && err.code === 'player_not_found') return null;
    throw err;
  });
  return {
    userId,
    username,
    public: profile !== null && profile.visibility === 'full',
    profile,
    level: (await accountLevelOf(db, settings, userId)).level,
    season: await botSeason(db, settings, userId, now),
  };
}

/** Recherche de carte (`/carte`), avec les éditions possédées par le compte actif. */
export async function botCardSearch(db: Db, q: string, userId: number | null) {
  const { rows } = await db.execute<{ id: number }>(sql`
    select c.id from cards c join games g on g.id = c.game_id
    where c.series_id = (select max(id) from series) and g.status = 'eligible'
      and ${nameMatches(sql`g.name`, q)}
    order by g.prestige_score desc nulls last, c.id limit 10
  `);
  const ids = rows.map((r) => r.id);
  const views = await loadCardViews(db, ids);
  const owned = new Map<
    number,
    { copyId: number; finish: string; quantity: number; season: boolean }[]
  >();
  if (userId && ids.length) {
    const { rows: copies } = await db.execute<{
      id: number;
      card_id: number;
      finish: string;
      quantity: number;
      season_id: number | null;
    }>(sql`
      select id, card_id, finish, quantity, season_id from user_cards
      where user_id = ${userId} and card_id = any(${sql.param(ids)}::int[]) order by id
    `);
    for (const c of copies) {
      const list = owned.get(c.card_id) ?? [];
      list.push({
        copyId: Number(c.id),
        finish: c.finish,
        quantity: c.quantity,
        season: c.season_id !== null,
      });
      owned.set(c.card_id, list);
    }
  }
  return {
    cards: ids.flatMap((id) => {
      const v = views.get(id);
      return v ? [{ ...v, owned: owned.get(id) ?? [] }] : [];
    }),
  };
}

/** Stock de packs (`/packs`) : packs classiques, prochain pack, packs de saison du jour. */
export async function botPacks(
  db: Db,
  settings: Settings,
  userId: number,
  pack: { max: number; regenMs: number },
  now: Date,
) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || u.bannedAt) throw new ApiError(404, 'player_not_found');
  const max = await packMaxFor(db, userId, pack.max, await economyRules(settings, db, now), now);
  const stock = computePackStock(
    { available: u.packsAvailable, updatedAt: u.packsUpdatedAt },
    now,
    { ...pack, max },
  );
  const ctx = await seasonContext(db, settings, now);
  let season = null;
  if (ctx?.playing) {
    const { rows } = await db.execute<{ opened: number }>(sql`
      select opened from season_packs_daily
      where user_id = ${userId} and season_id = ${ctx.season.id} and day = ${parisDayKey(now)}
    `);
    const daily = seasonDailyStock(
      ctx.eco['seasonPack.hours'],
      ctx.season,
      rows[0]?.opened ?? 0,
      now,
    );
    season = {
      code: ctx.season.code,
      available: daily.available,
      nextAt: daily.nextAt,
      expiresAt: daily.expiresAt,
    };
  }
  return {
    username: u.username,
    classic: { available: stock.available, max, nextAt: stock.nextPackAt },
    season,
  };
}

/** Saison (`/saison`) : set, passe, rang au classement (lu, rien n'est versé ici). */
export async function botSeason(db: Db, settings: Settings, userId: number, now: Date) {
  const ctx = await seasonContext(db, settings, now);
  if (!ctx) return null;
  const { rows } = await db.execute<{
    xp: number;
    tier: number;
    completed_at: Date | null;
    owned: number;
    total: number;
  }>(sql`
    select coalesce(us.xp, 0) as xp, coalesce(us.tier, 0) as tier, us.completed_at,
      (select count(*)::int from user_cards where user_id = ${userId} and season_id = ${ctx.season.id}) as owned,
      (select count(*)::int from season_cards where season_id = ${ctx.season.id}) as total
    from (select 1) one
    left join user_seasons us on us.user_id = ${userId} and us.season_id = ${ctx.season.id}
  `);
  const r = rows[0]!;
  const board = await seasonLeaderboard(db, ctx.season.id, ctx.eco['season.leaderboard']);
  const rank = board.entries.find((e) => e.userId === userId)?.rank ?? null;
  return {
    code: ctx.season.code,
    name: ctx.season.name,
    playing: ctx.playing,
    playEndsAt: ctx.season.playEndsAt,
    set: { owned: r.owned, total: r.total, completedAt: r.completed_at },
    pass: { tier: r.tier, tiers: ctx.eco['pass.tiers'], xp: r.xp },
    rank,
    participants: board.participants,
  };
}

/** Classement (`/classement`) : top 10 de la saison, et le rang du compte actif. */
export async function botLeaderboard(db: Db, settings: Settings, userId: number | null, now: Date) {
  const ctx = await seasonContext(db, settings, now);
  if (!ctx) return { season: null, top: [], me: null };
  const board = await seasonLeaderboard(db, ctx.season.id, ctx.eco['season.leaderboard']);
  return {
    season: ctx.season.code,
    top: board.entries.slice(0, 10).map((e) => ({
      rank: e.rank,
      username: e.username,
      completedAt: e.completedAt,
    })),
    me: userId ? (board.entries.find((e) => e.userId === userId)?.rank ?? null) : null,
    participants: board.participants,
  };
}

/** Matchs ouverts aux pronostics (`/prono`), avec le lien vers le jeu. */
export async function botOpenPredictions(db: Db, now: Date) {
  const { rows } = await db.execute<{
    id: number;
    code: string;
    name: string;
    phase: string;
    team_a: string;
    team_b: string;
    starts_at: Date;
  }>(sql`
    select m.id, e.code, e.name, m.phase, m.team_a, m.team_b, m.starts_at
    from event_matches m join events e on e.id = m.event_id
    where e.status = 'active' and e.type = 'esport' and m.status = 'scheduled' and m.starts_at > ${now}
    order by m.starts_at limit 25
  `);
  return {
    matches: rows.map((m) => ({
      matchId: m.id,
      event: m.code,
      eventName: m.name,
      phase: m.phase,
      teamA: m.team_a,
      teamB: m.team_b,
      startsAt: m.starts_at,
      path: `/evenements/${m.code}`,
    })),
  };
}

/** Rôles à attribuer (§25.3.3), calculés sur le compte principal du groupe. */
export async function botRoles(db: Db, settings: Settings, discordId: string, now: Date) {
  const group = await discordGroup(db, discordId);
  const primary = group?.members.find((m) => m.isPrimary) ?? null;
  if (!group || !primary) return { discordId, userId: null, roles: [] as string[] };
  const userId = primary.userId;
  const { rows } = await db.execute<{
    seasons: string[];
    hof: number;
    leader: boolean;
    top100_past: boolean;
  }>(sql`
    select
      coalesce((select array_agg(s.code) from user_seasons us join seasons s on s.id = us.season_id
                where us.user_id = ${userId} and us.participant_number is not null), '{}') as seasons,
      (select count(distinct uc.card_id)::int from user_cards uc join cards c on c.id = uc.card_id
         where uc.user_id = ${userId} and uc.season_id is null and c.rarity = 'hof') as hof,
      exists (select 1 from clan_members where user_id = ${userId} and role = 'leader') as leader,
      -- Top 100 archivé (season_awards) de la dernière saison classée : le rôle reste après la
      -- fin de la saison, même quand la suivante a commencé (audit du 12/12, B3).
      exists (
        select 1 from season_awards sa
        where sa.user_id = ${userId} and sa.rank <= 100 and sa.season_id = (
          select a2.season_id from season_awards a2 join seasons s2 on s2.id = a2.season_id
          order by s2.starts_at desc limit 1
        )
      ) as top100_past
  `);
  const ctx = await seasonContext(db, settings, now);
  const rating = await ratingOf(db, settings, userId, now);
  const ranks = (await settings.economy(null))['duel.ranking'].ranks;
  const board = ctx
    ? await seasonLeaderboard(db, ctx.season.id, ctx.eco['season.leaderboard'])
    : null;
  const { rows: faction } = ctx
    ? await db.execute<{ slug: string }>(sql`
        select faction_slug as slug from user_factions where user_id = ${userId} and season_id = ${ctx.season.id}
      `)
    : { rows: [] };
  const r = rows[0]!;
  return {
    discordId,
    userId,
    roles: discordRoles({
      linked: true,
      banned: primary.banned,
      seasons: r.seasons,
      duelRank: rating.games > 0 ? rankOf(rating.rating, ranks).key : null,
      top100: r.top100_past || !!board?.entries.some((e) => e.userId === userId && e.rank <= 100),
      hofCards: r.hof,
      clanLeader: r.leader,
      faction: faction[0]?.slug ?? null,
    }),
  };
}

/**
 * Données de la page de rendu d'un exemplaire (image du bot) : la vue de la carte telle que la
 * voit son propriétaire (« Afficher comme », version Saison), avec sa finition et son édition.
 */
export async function renderCardData(db: Db, copyId: number) {
  const { rows } = await db.execute<{
    user_id: number;
    card_id: number;
    finish: string;
    is_bound: boolean;
    combat: boolean;
    vip: boolean;
    season_id: number | null;
    event_name: string | null;
    username: string;
  }>(sql`
    select uc.user_id, uc.card_id, uc.finish, uc.is_bound, uc.combat, uc.vip, uc.season_id,
           e.name as event_name, u.username
    from user_cards uc join users u on u.id = uc.user_id left join events e on e.id = uc.event_id
    where uc.id = ${copyId} and u.banned_at is null
  `);
  const c = rows[0];
  if (!c) throw new ApiError(404, 'copy_not_found');
  const views = await applyLooks(db, c.user_id, await loadCardViews(db, [c.card_id]));
  const base = views.get(c.card_id);
  if (!base) throw new ApiError(404, 'copy_not_found');
  const sv = c.season_id
    ? (await loadSeasonVersions(db, [c.card_id]))
        .get(c.card_id)
        ?.find((x) => x.seasonId === c.season_id)
    : undefined;
  return {
    username: c.username,
    card: {
      ...(sv ? withSeasonVersion(base, sv) : base),
      finish: c.finish,
      isBound: c.is_bound,
      combat: c.combat,
      vip: c.vip,
      eventName: c.event_name,
      discovered: true,
    },
  };
}

/** Discord d'un compte (webhooks qui ne portent que l'identifiant du joueur). */
export async function botDiscordOfUser(db: Db, userId: number) {
  const { rows } = await db.execute<{
    discord_id: string;
    is_primary: boolean;
    privacy: string | null;
    discord_mention: boolean | null;
  }>(sql`
    select l.discord_id, l.is_primary, p.privacy, p.discord_mention
    from discord_links l left join user_profiles p on p.user_id = l.user_id
    where l.user_id = ${userId}
  `);
  const r = rows[0];
  return {
    userId,
    discordId: r?.discord_id ?? null,
    isPrimary: r?.is_primary ?? false,
    /** Mentionner ce joueur dans #drops (choix du joueur, sinon profil public). */
    mention: r ? wantsDropMention(r.privacy ?? 'public', r.discord_mention) : false,
  };
}

/**
 * Rappels de 23 h (§25.3.4) : Discord ayant activé l'option, dont le compte principal a encore
 * des packs de saison du jour à ouvrir.
 */
export async function botReminders(db: Db, settings: Settings, now: Date) {
  const ctx = await seasonContext(db, settings, now);
  if (!ctx?.playing) return { reminders: [] };
  const { rows } = await db.execute<{
    discord_id: string;
    user_id: number;
    username: string;
    opened: number | null;
  }>(sql`
    select a.discord_id, l.user_id, u.username, d.opened
    from discord_accounts a
    join discord_links l on l.discord_id = a.discord_id and l.is_primary
    join users u on u.id = l.user_id and u.banned_at is null
    left join season_packs_daily d on d.user_id = l.user_id and d.season_id = ${ctx.season.id}
      and d.day = ${parisDayKey(now)}
    where a.dm_season_reminder
  `);
  const out = [];
  for (const r of rows) {
    const stock = seasonDailyStock(ctx.eco['seasonPack.hours'], ctx.season, r.opened ?? 0, now);
    if (stock.available > 0) {
      out.push({
        discordId: r.discord_id,
        username: r.username,
        available: stock.available,
        expiresAt: stock.expiresAt,
      });
    }
  }
  return { reminders: out };
}

/**
 * Rappel de 18 h « stock plein » (01/11, `FEATURE_STOCK_REMINDER`) : mêmes Discord que le
 * rappel de 23 h (option activée, compte principal), dont le stock de packs classiques est plein
 * (chaque pack en plus serait perdu).
 */
export async function botStockReminders(
  db: Db,
  settings: Settings,
  pack: { max: number; regenMs: number },
  now: Date,
) {
  const rules = await economyRules(settings, db, now);
  const { rows } = await db.execute<{
    discord_id: string;
    user_id: number;
    username: string;
    packs_available: number;
    packs_updated_at: Date;
  }>(sql`
    select a.discord_id, l.user_id, u.username, u.packs_available, u.packs_updated_at
    from discord_accounts a
    join discord_links l on l.discord_id = a.discord_id and l.is_primary
    join users u on u.id = l.user_id and u.banned_at is null
    where a.dm_season_reminder
  `);
  const out = [];
  for (const r of rows) {
    if (!(await featureForTx(db, r.user_id, 'FEATURE_STOCK_REMINDER'))) continue;
    // Remplacé par les alertes de packs (20/12) : jamais deux messages pour le même stock.
    if (await featureForTx(db, r.user_id, 'FEATURE_PACK_ALERTS')) continue;
    const max = await packMaxFor(db, r.user_id, pack.max, rules, now);
    const stock = computePackStock(
      { available: r.packs_available, updatedAt: new Date(r.packs_updated_at) },
      now,
      { ...pack, max },
    );
    if (stock.available >= max) {
      out.push({ discordId: r.discord_id, username: r.username, available: stock.available, max });
    }
  }
  return { reminders: out };
}

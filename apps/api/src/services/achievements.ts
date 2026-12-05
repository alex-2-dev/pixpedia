import { featureFor } from './feature-access';
import { sql } from 'drizzle-orm';
import { currencyLedger, userAchievements, users, type Db, type Settings } from '@pixpedia/db';
import {
  achievementView,
  newAchievements,
  newSpecialAchievements,
  specialKey,
  specialView,
  SPECIAL_ACHIEVEMENTS,
  type SpecialStats,
} from '@pixpedia/shared';
import { notify, playerStats } from './community';
import { seasonContext } from './season';

/** Paliers des succès du joueur : sans les paliers de collection si leur lot est fermé. */
async function achievementsConfig(db: Db, settings: Settings, userId: number) {
  const cfg = (await settings.economy(null)).achievements;
  if (await featureFor(db, settings, userId, 'FEATURE_COLLECTION_MILESTONES')) return cfg;
  return { ...cfg, milestones: [] };
}

/**
 * Succès (lot 6, `FEATURE_TRADES`, §5.8) : paliers permanents calculés depuis les statistiques
 * du joueur, vérifiés après les actions qui les font avancer (révélation, forge, échange, ami,
 * duel) et à l'ouverture de la page. Un palier atteint rapporte ses éclats une seule fois.
 */
export async function checkAchievements(db: Db, settings: Settings, userId: number, now: Date) {
  if (!(await settings.flags()).FEATURE_TRADES) return [];
  const cfg = await achievementsConfig(db, settings, userId);
  const stats = await playerStats(db, userId);
  const { rows } = await db.execute<{ metric: string; tier: number }>(
    sql`select metric, tier from user_achievements where user_id = ${userId}`,
  );
  const have = new Set(rows.map((r) => `${r.metric}:${r.tier}`));
  const fresh = newAchievements(cfg, stats, have);
  // Catalogue (retours D2) : succès spéciaux, de saison et secrets.
  const eco = await settings.economy(null);
  const ctx = await seasonContext(db, settings, now).catch(() => null);
  const season = ctx
    ? {
        id: ctx.season.id,
        startsAt: ctx.season.startsAt,
        endsAt: ctx.season.endsAt,
        passTiers: (await settings.economy(ctx.season.id))['pass.tiers'],
      }
    : null;
  const special = await specialStats(db, userId, season);
  const freshSpecial = newSpecialAchievements(
    { ...special, cards: stats.cards },
    have,
    ctx ? ctx.season.number : null,
  );
  const specialShards = eco['achievements.specialShards'];
  for (const a of freshSpecial) {
    fresh.push({
      metric: specialKey(a.code) as never,
      tier: a.seasonal ? ctx!.season.number : 0,
      shards: specialShards[a.code] ?? 0,
      label: a.title,
    });
  }
  if (!fresh.length) return [];
  return db.transaction(async (tx) => {
    // `on conflict` : deux vérifications en même temps ne versent jamais deux fois.
    const inserted = await tx
      .insert(userAchievements)
      .values(
        fresh.map((f) => ({
          userId,
          metric: f.metric,
          tier: f.tier,
          shards: f.shards,
          achievedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning();
    const shards = inserted.reduce((a, r) => a + r.shards, 0);
    if (shards > 0) {
      await tx
        .update(users)
        .set({ shards: sql`${users.shards} + ${shards}` })
        .where(sql`${users.id} = ${userId}`);
      await tx
        .insert(currencyLedger)
        .values({ userId, currency: 'shards', delta: shards, reason: 'achievement' });
    }
    const done = fresh.filter((f) =>
      inserted.some((r) => r.metric === f.metric && r.tier === f.tier),
    );
    for (const f of done) {
      // Titre ou badge du catalogue : cosmétique lié au compte (« achievement:<code> »).
      const def = SPECIAL_ACHIEVEMENTS.find((a) => specialKey(a.code) === f.metric);
      if (def && def.reward.kind !== 'shards') {
        await tx.execute(sql`
          insert into user_cosmetics (user_id, cosmetic_ref, kind, obtained_at)
          values (${userId}, ${`achievement:${def.code}`}, ${def.reward.kind}, ${now.toISOString()}::timestamptz)
          on conflict do nothing
        `);
      }
      await notify(tx, userId, 'achievement', { label: f.label, shards: f.shards }, now);
    }
    return done;
  });
}

/**
 * Vérification après une action : jamais d'erreur renvoyée au joueur pour un succès.
 * Regroupée par joueur (05/12) : pendant une vérification, les demandes suivantes n'en lancent
 * qu'une seule de plus, à la fin, sur l'état final (« Tout révéler » sur 10 packs en lançait 10
 * en parallèle, en concurrence avec les révélations suivantes).
 */
export function checkAchievementsLater(
  db: Db,
  settings: Settings,
  userId: number,
  now: Date,
  log: (err: unknown) => void,
) {
  const queued = pending.get(userId);
  if (queued) {
    queued.again = true;
    queued.now = now;
    return;
  }
  const entry = { again: false, now };
  pending.set(userId, entry);
  const run = (async () => {
    try {
      do {
        entry.again = false;
        await checkAchievements(db, settings, userId, entry.now).catch(log);
      } while (entry.again);
    } finally {
      pending.delete(userId);
    }
  })().finally(() => running.delete(run));
  running.add(run);
}

const pending = new Map<number, { again: boolean; now: Date }>();
const running = new Set<Promise<unknown>>();
/** Attend les vérifications en cours (tests, arrêt du serveur). */
export async function settleAchievements() {
  await Promise.all([...running]);
}

/** Page Succès : chaque mesure, ses paliers (atteints avec leur date), le prochain à viser. */
export async function achievementsOf(db: Db, settings: Settings, userId: number, now: Date) {
  await checkAchievements(db, settings, userId, now);
  const cfg = await achievementsConfig(db, settings, userId);
  const stats = await playerStats(db, userId);
  const { rows } = await db.execute<{ metric: string; tier: number; achieved_at: Date }>(
    sql`select metric, tier, achieved_at from user_achievements where user_id = ${userId}`,
  );
  const at = new Map(rows.map((r) => [`${r.metric}:${r.tier}`, r.achieved_at]));
  const view = achievementView(cfg, stats).map((m) => ({
    ...m,
    tiers: m.tiers.map((t) => ({ ...t, achievedAt: at.get(`${m.metric}:${t.tier}`) ?? null })),
  }));
  // Catalogue (retours D2) : progression, secrets cachés tant qu'ils ne sont pas débloqués.
  const ctx = await seasonContext(db, settings, now).catch(() => null);
  const special = await specialStats(
    db,
    userId,
    ctx
      ? {
          id: ctx.season.id,
          startsAt: ctx.season.startsAt,
          endsAt: ctx.season.endsAt,
          passTiers: (await settings.economy(ctx.season.id))['pass.tiers'],
        }
      : null,
  );
  const shards = (await settings.economy(null))['achievements.specialShards'];
  const specials = SPECIAL_ACHIEVEMENTS.map((a) => {
    const key = `${specialKey(a.code)}:${a.seasonal ? (ctx?.season.number ?? -1) : 0}`;
    const v = specialView(a, special[a.stat], at.has(key));
    return {
      ...v,
      reward:
        v.reward?.kind === 'shards'
          ? { kind: 'shards' as const, amount: shards[a.code] ?? 0 }
          : v.reward,
      achievedAt: at.get(key) ?? null,
    };
  });
  const total = view.reduce((a, m) => a + m.tiers.length, 0) + specials.length;
  const done =
    view.reduce((a, m) => a + m.tiers.filter((t) => t.done).length, 0) +
    specials.filter((x) => x.done).length;
  return { done, total, metrics: view, specials };
}

/**
 * Mesures du catalogue de succès (retours D2). `season` : saison en cours (succès de saison),
 * `null` hors saison.
 */
export async function specialStats(
  db: Pick<Db, 'execute'>,
  userId: number,
  season: { id: number; startsAt: Date; endsAt: Date | null; passTiers: number } | null,
): Promise<SpecialStats> {
  const sid = season?.id ?? 0;
  const { rows } = await db.execute<Record<keyof SpecialStats, number>>(sql`
    with mine as (
      select uc.card_id, uc.finish, c.rarity from user_cards uc join cards c on c.id = uc.card_id
      where uc.user_id = ${userId}
    ), classic as (
      select distinct uc.card_id from user_cards uc where uc.user_id = ${userId} and uc.season_id is null
    ), oc as (
      select sc.set_id, count(distinct sc.card_id)::int as n
      from classic join set_cards sc on sc.card_id = classic.card_id group by sc.set_id
    ), games_of as (
      select d.id, case when d.p0 = ${userId} then 0 else 1 end as side,
             (d.winner = case when d.p0 = ${userId} then 0 else 1 end) as won, d.ended_at
      from duels d where d.status = 'over' and d.mode <> 'tutorial'
        and (d.p0 = ${userId} or d.p1 = ${userId})
    ), streaks as (
      select won, count(*) filter (where not won) over (order by ended_at, id) as grp from games_of
    )
    select
      (select count(*)::int from oc join sets s on s.id = oc.set_id
         where oc.n = s.total and s.type = 'platform' and s.series_id = (select max(id) from series)) as "platformSets",
      (select count(distinct card_id)::int from mine where rarity = 'boss') as boss,
      (select count(distinct rarity)::int from mine) as "raritiesOwned",
      (select count(*)::int from mine where finish = 'holo') as holo,
      (select count(*)::int from mine where finish in ('fullart', 'full_art')) as fullart,
      (select count(*)::int from (select card_id from mine group by card_id
         having count(distinct finish) >= 3) x) as "threeEditions",
      coalesce((select max(n)::int from (select count(*) as n from streaks where won group by grp) x), 0) as "bestWinStreak",
      (select count(*)::int from games_of g where g.won
         and exists (select 1 from duel_turns t, jsonb_array_elements(t.events) e
                      where t.duel_id = g.id and e->>'type' = 'pose' and (e->>'side')::int = g.side)
         and not exists (select 1 from duel_turns t, jsonb_array_elements(t.events) e
                      join cards c on c.id = (e->>'cardId')::int
                      where t.duel_id = g.id and e->>'type' = 'pose' and (e->>'side')::int = g.side
                        and c.rarity in ('boss', 'final', 'hof'))) as "lowDeckWins",
      (select (tutorial_duel_done_at is not null)::int from users where id = ${userId}) as "tutorialDone",
      (select (count(*) > 0)::int from user_seasons where user_id = ${userId} and season_id = ${sid}
         and tier >= ${season?.passTiers ?? 1_000_000}) as "passDone",
      (select (count(*) > 0)::int from user_seasons where user_id = ${userId} and season_id = ${sid}
         and completed_at is not null) as "seasonSetDone",
      (select (count(*) > 0)::int from season_awards where user_id = ${userId} and season_id = ${sid}
         and rank <= 100) as "seasonTop100",
      (select count(distinct date_trunc('week', opened_at at time zone 'Europe/Paris'))::int
         from pack_openings where user_id = ${userId}
           and opened_at >= ${season ? season.startsAt.toISOString() : '2999-01-01'}::timestamptz
           and opened_at < ${season?.endsAt ? season.endsAt.toISOString() : '2999-01-01'}::timestamptz) as "activeWeeks",
      (select (count(*) > 0)::int from clan_members where user_id = ${userId}) as "inClan",
      (select count(*)::int from friendships where status = 'accepted'
         and (user_low = ${userId} or user_high = ${userId})) as friends,
      (select (count(*) > 0)::int from discord_links where user_id = ${userId}) as "discordLinked",
      (select (count(*) > 0)::int from pack_openings where user_id = ${userId}
         and extract(hour from opened_at at time zone 'Europe/Paris') = 0
         and extract(minute from opened_at at time zone 'Europe/Paris') = 0) as "midnightPack",
      (select (count(*) > 0)::int from mine join cards c on c.id = mine.card_id
         join games g on g.id = c.game_id where lower(g.name) = 'pong') as "ownsPong",
      (select coalesce(sum((result->>'copies')::int), 0)::int from recycle_requests
         where user_id = ${userId}) as "bigRecycle",
      coalesce((select max(n)::int from (select count(*) as n from pack_openings where user_id = ${userId}
         group by (opened_at at time zone 'Europe/Paris')::date) x), 0) as "packsInADay",
      (select (count(*) > 0)::int from (select cards from pack_openings where user_id = ${userId}
         order by id limit 1) f, jsonb_array_elements(f.cards) e where e->>'rarity' = 'hof') as "hofFirstPack"
  `);
  const r = rows[0]!;
  return Object.fromEntries(
    Object.entries(r).map(([k, v]) => [k, Number(v ?? 0)]),
  ) as unknown as SpecialStats;
}

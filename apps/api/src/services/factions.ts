import { and, eq, sql } from 'drizzle-orm';
import { factionPoints, seasonFactions, seasonFronts, type Db } from '@pixpedia/db';
import { factionPackPoints, factionStandings, type EconomyConfig } from '@pixpedia/shared';
import { groupIds } from './linked-accounts';
import type { SeasonRow } from './season';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

/**
 * Factions d'une saison (§26.3 quater, CONSOLE WARS), génériques : une saison sans faction ne
 * change rien. Points versés dans la transaction de l'action : pack de saison ouvert, carte de
 * son camp **révélée** (jamais à l'ouverture : rien ne fuit avant la révélation), set fini.
 */

const WEEK = 7 * 86_400_000;

export function seasonWeek(season: Pick<SeasonRow, 'startsAt'>, now: Date): number {
  return Math.max(1, Math.floor((now.getTime() - season.startsAt.getTime()) / WEEK) + 1);
}

export async function currentFront(db: Exec, season: SeasonRow, now: Date): Promise<string | null> {
  const [f] = await db
    .select({ slug: seasonFronts.factionSlug })
    .from(seasonFronts)
    .where(
      and(eq(seasonFronts.seasonId, season.id), eq(seasonFronts.week, seasonWeek(season, now))),
    );
  return f?.slug ?? null;
}

export async function userFaction(
  db: Exec,
  userId: number,
  seasonId: number,
): Promise<string | null> {
  // Comptes liés (§25.3.1) : la même faction pour tout le groupe, le premier choix s'impose.
  const { rows } = await db.execute<{ slug: string }>(sql`
    select f.faction_slug as slug from user_factions f
    where f.season_id = ${seasonId} and f.user_id = any(${sql.param(await groupIds(db, userId))}::int[])
    order by (f.user_id = ${userId}) desc, f.chosen_at limit 1
  `);
  return rows[0]?.slug ?? null;
}

async function addPoints(
  tx: Tx,
  season: SeasonRow,
  userId: number,
  faction: string,
  points: number,
  reason: string,
  now: Date,
): Promise<void> {
  if (points <= 0) return;
  await tx
    .insert(factionPoints)
    .values({ seasonId: season.id, factionSlug: faction, userId, points, reason, createdAt: now });
}

export async function onFactionSeasonPack(
  tx: Tx,
  userId: number,
  season: SeasonRow,
  eco: EconomyConfig,
  now: Date,
): Promise<void> {
  const faction = await userFaction(tx, userId, season.id);
  if (!faction) return;
  const front = (await currentFront(tx, season, now)) === faction;
  await addPoints(
    tx,
    season,
    userId,
    faction,
    factionPackPoints(eco['factions.points'], 0, front),
    'season_pack',
    now,
  );
}

export async function onFactionCardRevealed(
  tx: Tx,
  userId: number,
  season: SeasonRow,
  cardId: number,
  eco: EconomyConfig,
  now: Date,
): Promise<void> {
  const faction = await userFaction(tx, userId, season.id);
  if (!faction) return;
  const { rows } = await tx.execute<{ faction: string | null }>(sql`
    select faction from season_cards where season_id = ${season.id} and card_id = ${cardId}
  `);
  if (rows[0]?.faction !== faction) return;
  const rules = eco['factions.points'];
  const front = (await currentFront(tx, season, now)) === faction;
  const points = rules.factionCard * (front ? rules.frontMultiplier : 1);
  await addPoints(tx, season, userId, faction, points, 'faction_card', now);
}

export async function onFactionSetComplete(
  tx: Tx,
  userId: number,
  season: SeasonRow,
  eco: EconomyConfig,
  now: Date,
): Promise<void> {
  const faction = await userFaction(tx, userId, season.id);
  if (faction)
    await addPoints(
      tx,
      season,
      userId,
      faction,
      eco['factions.points'].setComplete,
      'set_complete',
      now,
    );
}

/** Classement des factions en moyenne par joueur actif (au moins un point dans la saison). */
export async function factionBoard(db: Exec, seasonId: number) {
  const factions = await db
    .select()
    .from(seasonFactions)
    .where(eq(seasonFactions.seasonId, seasonId));
  const { rows } = await db.execute<{ slug: string; points: number; active: number }>(sql`
    select faction_slug as slug, sum(points)::int as points, count(distinct user_id)::int as active
    from faction_points where season_id = ${seasonId} group by faction_slug
  `);
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return factionStandings(
    factions.map((f) => ({
      slug: f.slug,
      points: bySlug.get(f.slug)?.points ?? 0,
      activePlayers: bySlug.get(f.slug)?.active ?? 0,
    })),
  ).map((r) => {
    const f = factions.find((x) => x.slug === r.slug)!;
    return { ...r, name: f.name, color: f.color, emblem: f.emblem };
  });
}

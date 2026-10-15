import { and, desc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { currencyLedger, seasons, userSeasons, users, type Db, type Settings } from '@pixpedia/db';
import { overflowPacks, passTier, type EconomyConfig } from '@pixpedia/shared';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type SeasonRow = typeof seasons.$inferSelect;

/**
 * Saison en cours (spec §26.3) : programmée, en cours ou en transition, et dont les dates
 * entourent maintenant (heure du jeu). `playing` : les packs de saison tombent encore.
 */
export interface SeasonContext {
  season: SeasonRow;
  playing: boolean;
  eco: EconomyConfig;
}

export async function currentSeason(db: Db | Tx, now: Date): Promise<SeasonRow | null> {
  const [row] = await db
    .select()
    .from(seasons)
    .where(
      and(
        inArray(seasons.status, ['scheduled', 'active', 'transition']),
        lte(seasons.startsAt, now),
        gt(seasons.endsAt, now),
      ),
    )
    .orderBy(desc(seasons.startsAt))
    .limit(1);
  return row ?? null;
}

/** Contexte de saison quand le lot est ouvert, sinon `null` (rien ne change pour les joueurs). */
export async function seasonContext(
  db: Db | Tx,
  settings: Settings,
  now: Date,
): Promise<SeasonContext | null> {
  if (!(await settings.flags()).FEATURE_SEASONS) return null;
  const season = await currentSeason(db, now);
  if (!season) return null;
  return { season, playing: now < season.playEndsAt, eco: await settings.economy(season.id) };
}

/** Ligne de progression du joueur dans la saison (créée à la première action). */
export async function ensureUserSeason(tx: Tx | Db, userId: number, seasonId: number) {
  await tx.insert(userSeasons).values({ userId, seasonId }).onConflictDoNothing();
}

export async function lockUserSeason(tx: Tx, userId: number, seasonId: number) {
  await ensureUserSeason(tx, userId, seasonId);
  const [row] = await tx
    .select()
    .from(userSeasons)
    .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, seasonId)))
    .for('update');
  return row!;
}

/**
 * XP du passe (§26.8) : les récompenses de chaque palier franchi sont versées tout de suite
 * (packs de saison bonus, jetons, Pixels, éclats, cosmétiques), puis 1 pack bonus tous les
 * 300 XP après le dernier palier. Rien hors des jours de jeu de la saison.
 */
export async function addSeasonXp(
  tx: Tx,
  userId: number,
  ctx: SeasonContext | null,
  amount: number,
  now: Date,
): Promise<void> {
  if (!ctx || !ctx.playing || amount <= 0) return;
  const { season, eco } = ctx;
  const row = await lockUserSeason(tx, userId, season.id);
  const xp = row.xp + amount;
  const tier = passTier(xp, eco);
  let bonus = 0;
  let tokens = 0;
  let pixels = 0;
  let shards = 0;
  for (let t = row.tier; t < tier; t++) {
    const reward = eco['pass.rewards'][t];
    if (!reward) continue;
    if (reward.type === 'seasonPacks') bonus += reward.amount;
    else if (reward.type === 'tokens') tokens += reward.amount;
    else if (reward.type === 'pixels') pixels += reward.amount;
    else if (reward.type === 'shards') shards += reward.amount;
    else {
      await tx.execute(sql`
        insert into user_cosmetics (user_id, cosmetic_ref, kind, season_id, obtained_at)
        values (${userId}, ${`${season.code}:${reward.kind}:${t + 1}`}, ${reward.kind}, ${season.id}, ${now})
        on conflict do nothing
      `);
    }
  }
  const overflow = overflowPacks(xp, eco);
  bonus += Math.max(0, overflow - row.overflowPacks);
  await tx
    .update(userSeasons)
    .set({
      xp,
      tier,
      bonusPacks: row.bonusPacks + bonus,
      tokens: row.tokens + tokens,
      pixels: row.pixels + pixels,
      overflowPacks: Math.max(row.overflowPacks, overflow),
    })
    .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, season.id)));
  if (shards) {
    await tx
      .update(users)
      .set({ shards: sql`${users.shards} + ${shards}` })
      .where(eq(users.id, userId));
    await tx.insert(currencyLedger).values({
      userId,
      currency: 'shards',
      delta: shards,
      reason: 'season_pass',
      refId: season.id,
    });
  }
}

/** Cadeau de la 1re semaine (§26.10) : 2 packs de saison bonus, versés dès qu'une saison joue. */
export async function grantPendingSeasonRewards(
  tx: Tx,
  userId: number,
  ctx: SeasonContext | null,
  now: Date,
): Promise<number> {
  if (!ctx || !ctx.playing) return 0;
  const { rows } = await tx.execute<{ amount: number }>(sql`
    update user_rewards set granted_at = ${now}
    where user_id = ${userId} and kind = 'season_packs' and granted_at is null
    returning amount
  `);
  const packs = rows.reduce((a, r) => a + r.amount, 0);
  if (packs) {
    await lockUserSeason(tx, userId, ctx.season.id);
    await tx
      .update(userSeasons)
      .set({ bonusPacks: sql`${userSeasons.bonusPacks} + ${packs}` })
      .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, ctx.season.id)));
  }
  return packs;
}

import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import {
  currencyLedger,
  notifications,
  pixelWeekly,
  seasons,
  userSeasons,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  overflowPacks,
  parisDayKey,
  passTier,
  startOfParisWeek,
  type EconomyConfig,
  type Rarity,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { featureForTx } from './feature-access';
import { afterSeasonCard, checkParticipation } from './season-rewards';
import { chosenBetaSeason } from './beta-season';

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
  /** Lot 3b ouvert (`FEATURE_SEASON_REWARDS`) : paliers, pack collection, participation. */
  rewards: boolean;
}

export async function currentSeason(db: Db | Tx, now: Date): Promise<SeasonRow | null> {
  // Bêta : la copie de test choisie par le joueur passe devant (jamais sur le jeu).
  const chosen = await chosenBetaSeason(db);
  if (chosen) return chosen;
  const [row] = await db
    .select()
    .from(seasons)
    .where(
      and(
        // Copies de test de la bêta : seulement pour qui les a choisies.
        isNull(seasons.betaOfId),
        inArray(seasons.status, ['scheduled', 'active', 'transition']),
        lte(seasons.startsAt, now),
        or(isNull(seasons.endsAt), gt(seasons.endsAt, now)),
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
  const flags = await settings.flags();
  if (!flags.FEATURE_SEASONS) return null;
  const season = await currentSeason(db, now);
  if (!season) return null;
  const playing = season.playEndsAt === null || now < season.playEndsAt;
  return {
    season,
    playing,
    eco: await settings.economy(season.id),
    rewards: flags.FEATURE_SEASON_REWARDS,
  };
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
  // Retour #10 (bêta) : le joueur est prévenu qu'un pack l'attend (toast et cloche).
  if (bonus && (await featureForTx(tx, userId, 'FEATURE_PACK_NOTICES'))) {
    await tx.insert(notifications).values({
      userId,
      kind: 'season_packs',
      payload: { amount: bonus, source: 'pass', tier },
      createdAt: now,
    });
  }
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
  // Seuil de participation (packs de saison et palier du passe) : carte de saison numérotée.
  await checkParticipation(tx, userId, ctx, now);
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

/** Set de saison complet : daté à la seconde (classement des premiers, §26.3). */
export async function checkSeasonCompletion(
  tx: Tx,
  userId: number,
  seasonId: number,
  now: Date,
): Promise<boolean> {
  const { rows } = await tx.execute<{ complete: boolean }>(sql`
    select (select count(*) from season_cards where season_id = ${seasonId})
         = (select count(*) from user_cards where user_id = ${userId} and season_id = ${seasonId})
           as complete
  `);
  if (!rows[0]?.complete) return false;
  await tx.execute(sql`
    update user_seasons set completed_at = ${now}
    where user_id = ${userId} and season_id = ${seasonId} and completed_at is null
  `);
  return true;
}

/**
 * Fabrication d'une carte du set avec des jetons de saison (§26.3) : carte qui manque
 * seulement, coût selon la rareté (`seasonTokens.craftCost`), Édition Saison liée.
 */
export async function craftSeasonCard(
  db: Db,
  userId: number,
  ctx: SeasonContext,
  cardId: number,
  now: Date,
): Promise<{ cost: number; tokens: number }> {
  return db.transaction(async (tx) => {
    const { season, eco } = ctx;
    const row = await lockUserSeason(tx, userId, season.id);
    const { rows: found } = await tx.execute<{ rarity: Rarity }>(sql`
      select rarity from season_cards where season_id = ${season.id} and card_id = ${cardId}
    `);
    if (!found[0]) throw new ApiError(404, 'card_not_in_season');
    const { rows: owned } = await tx.execute(sql`
      select 1 from user_cards where user_id = ${userId} and card_id = ${cardId} and season_id = ${season.id}
    `);
    if (owned.length) throw new ApiError(409, 'already_owned');
    const cost = eco['seasonTokens.craftCost'][found[0].rarity];
    if (row.tokens < cost) throw new ApiError(409, 'not_enough_tokens');
    await tx.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, season_id, first_obtained_at)
      values (${userId}, ${cardId}, 'normal', true, ${season.id}, ${now})
    `);
    await tx
      .update(userSeasons)
      .set({ tokens: row.tokens - cost })
      .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, season.id)));
    await afterSeasonCard(tx, userId, season.id, ctx, now);
    return { cost, tokens: row.tokens - cost };
  });
}

/**
 * Pack classique contre des Pixels (§26.8) : 100 Pixels, 3 par semaine au plus. Le pack
 * rejoint le stock de packs gratuits (au-delà du maximum s'il le faut) : cartes libres, les
 * Pixels ne venant que du passe gratuit.
 */
export async function buyPixelPack(
  db: Db,
  userId: number,
  ctx: SeasonContext,
  now: Date,
): Promise<{ pixels: number; boughtThisWeek: number; seasonPack: boolean }> {
  return db.transaction(async (tx) => {
    const { season, eco } = ctx;
    const row = await lockUserSeason(tx, userId, season.id);
    const cost = eco['pixels.classicPackCost'];
    if (row.pixels < cost) throw new ApiError(409, 'not_enough_pixels');
    const week = parisDayKey(startOfParisWeek(now));
    await tx.insert(pixelWeekly).values({ userId, week }).onConflictDoNothing();
    const [usage] = await tx
      .select({ packs: pixelWeekly.packs })
      .from(pixelWeekly)
      .where(and(eq(pixelWeekly.userId, userId), eq(pixelWeekly.week, week)))
      .for('update');
    if (usage!.packs >= eco['pixels.weeklyLimit']) throw new ApiError(409, 'pixel_weekly_limit');
    await tx
      .update(pixelWeekly)
      .set({ packs: usage!.packs + 1 })
      .where(and(eq(pixelWeekly.userId, userId), eq(pixelWeekly.week, week)));
    // Retour #10 (bêta, `FEATURE_PIXEL_SEASON_PACKS`) : un pack de saison (bonus), plus un pack
    // classique. La clé de réglage garde son nom `pixels.classicPackCost` (valeurs enregistrées).
    const seasonPack = await featureForTx(tx, userId, 'FEATURE_PIXEL_SEASON_PACKS');
    await tx
      .update(userSeasons)
      .set({ pixels: row.pixels - cost, bonusPacks: row.bonusPacks + (seasonPack ? 1 : 0) })
      .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, season.id)));
    if (!seasonPack) {
      await tx
        .update(users)
        .set({ packsAvailable: sql`${users.packsAvailable} + 1` })
        .where(eq(users.id, userId));
    }
    if (await featureForTx(tx, userId, 'FEATURE_PACK_NOTICES')) {
      await tx.insert(notifications).values({
        userId,
        kind: 'season_packs',
        payload: { amount: 1, source: 'pixels', classic: !seasonPack },
        createdAt: now,
      });
    }
    return { pixels: row.pixels - cost, boughtThisWeek: usage!.packs + 1, seasonPack };
  });
}

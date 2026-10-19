import { and, eq, sql } from 'drizzle-orm';
import { seasonTierClaims, userSeasons, type Db } from '@pixpedia/db';
import {
  isParticipant,
  isRankedAccount,
  reachedTiers,
  seasonTitle,
  type EconomyConfig,
} from '@pixpedia/shared';
import { onFactionSetComplete } from './factions';
import { discordOf } from './linked-accounts';
import { checkSeasonCompletion, lockUserSeason, type SeasonContext } from './season';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Récompenses de saison (spec §26.3 bis, lot 3b, `FEATURE_SEASON_REWARDS`) versées dans la
 * transaction de l'action : paliers du set à chaque nouvelle carte, numéro de participant et
 * carte de saison au seuil de participation. Le classement est versé en fin de saison (worker).
 */

/** Cosmétique gagné (jamais acheté) ; un titre garde son texte dans la référence. */
export async function grantCosmetic(
  tx: Tx,
  userId: number,
  seasonId: number,
  ref: string,
  kind: string,
  now: Date,
): Promise<void> {
  await tx.execute(sql`
    insert into user_cosmetics (user_id, cosmetic_ref, kind, season_id, obtained_at)
    values (${userId}, ${ref}, ${kind}, ${seasonId}, ${now})
    on conflict do nothing
  `);
}

/**
 * Paliers du set atteints et pas encore versés : packs collection, cosmétiques et titre. Une
 * fois chacun (`season_tier_claims`). Renvoie les paliers versés maintenant.
 */
export async function grantSetTiers(
  tx: Tx,
  userId: number,
  seasonId: number,
  eco: EconomyConfig,
  now: Date,
): Promise<string[]> {
  const { rows } = await tx.execute<{
    code: string;
    starts_at: Date;
    total: number;
    owned: number;
    completed_at: Date | null;
  }>(sql`
    select s.code, s.starts_at,
           (select count(*)::int from season_cards where season_id = s.id) as total,
           (select count(*)::int from user_cards where user_id = ${userId} and season_id = s.id) as owned,
           (select completed_at from user_seasons where user_id = ${userId} and season_id = s.id) as completed_at
    from seasons s where s.id = ${seasonId}
  `);
  const s = rows[0];
  if (!s) return [];
  const reached = reachedTiers(
    s.owned,
    s.total,
    s.completed_at ? new Date(s.completed_at) : null,
    new Date(s.starts_at),
    eco['seasonSet.tiers'],
  );
  const granted: string[] = [];
  for (const tier of reached) {
    const inserted = await tx
      .insert(seasonTierClaims)
      .values({ userId, seasonId, tier: tier.key, claimedAt: now })
      .onConflictDoNothing()
      .returning({ tier: seasonTierClaims.tier });
    if (!inserted.length) continue;
    granted.push(tier.key);
    if (tier.collectionPacks) {
      await lockUserSeason(tx, userId, seasonId);
      await tx
        .update(userSeasons)
        .set({ collectionPacks: sql`${userSeasons.collectionPacks} + ${tier.collectionPacks}` })
        .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, seasonId)));
    }
    for (const kind of tier.cosmetics) {
      await grantCosmetic(tx, userId, seasonId, `${s.code}:${tier.key}:${kind}`, kind, now);
    }
    if (tier.title) {
      await grantCosmetic(
        tx,
        userId,
        seasonId,
        `${s.code}:title:${seasonTitle(tier.title, s.code)}`,
        'title',
        now,
      );
    }
  }
  return granted;
}

/**
 * Nouvelle carte dans le set de saison (révélation, fabrication) : set complet daté à la
 * seconde, puis paliers du set si le lot 3b est ouvert.
 */
export async function afterSeasonCard(
  tx: Tx,
  userId: number,
  seasonId: number,
  ctx: SeasonContext | null | undefined,
  now: Date,
): Promise<void> {
  const row = await lockUserSeason(tx, userId, seasonId);
  const completed = !row.completedAt && (await checkSeasonCompletion(tx, userId, seasonId, now));
  if (completed && ctx?.season.id === seasonId) {
    await onFactionSetComplete(tx, userId, ctx.season, ctx.eco, now);
  }
  if (ctx?.rewards && ctx.season.id === seasonId) {
    await grantSetTiers(tx, userId, seasonId, ctx.eco, now);
  }
}

/**
 * Seuil de participation atteint (§26.3 bis : 20 packs de saison et le palier 5) : numéro de
 * participant dans l'ordre d'arrivée, et la carte de saison numérotée. Une seule fois.
 */
export async function checkParticipation(
  tx: Tx,
  userId: number,
  ctx: SeasonContext,
  now: Date,
): Promise<number | null> {
  if (!ctx.rewards) return null;
  const row = await lockUserSeason(tx, userId, ctx.season.id);
  if (row.participantNumber !== null) return row.participantNumber;
  if (!isParticipant(row, ctx.eco['season.participation'])) return null;
  // Récompenses par personne (carte de saison numérotée, thème) : au compte principal d'un
  // groupe de comptes liés seulement (§25.3.1).
  if (!isRankedAccount(await discordOf(tx, userId))) return null;
  // Un numéro par ordre d'arrivée : les arrivées simultanées passent l'une après l'autre.
  await tx.execute(sql`select pg_advisory_xact_lock(4242, ${ctx.season.id})`);
  const { rows } = await tx.execute<{ n: number }>(sql`
    select coalesce(max(participant_number), 0)::int + 1 as n
    from user_seasons where season_id = ${ctx.season.id}
  `);
  const n = rows[0]!.n;
  await tx
    .update(userSeasons)
    .set({ participantNumber: n, participatedAt: now })
    .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, ctx.season.id)));
  await grantCosmetic(
    tx,
    userId,
    ctx.season.id,
    `${ctx.season.code}:seasonCard`,
    'seasonCard',
    now,
  );
  return n;
}

import { and, eq, sql } from 'drizzle-orm';
import { cards, currencyLedger, forgeLog, games, users, type Db } from '@pixpedia/db';
import { parisParts, type Rarity } from '@pixpedia/shared';
import { ApiError } from '../errors';
import type { EconomyRules } from './economy';
import { featureForTx } from './feature-access';
import { trackMissions } from './missions';

/** Éclats ajoutés par une mission terminée pendant la fabrication (solde relu). */
async function missionBonus(tx: Tx, userId: number, before: number): Promise<number> {
  const [u] = await tx.select({ shards: users.shards }).from(users).where(eq(users.id, userId));
  return (u?.shards ?? before) - before;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Saison de la forge (limites 1 Hall of Fame et 3 Boss finals par saison) : le code de la
 * saison en cours (« S0 ») ; hors saison, le trimestre à l'heure de Paris (« 2026-T4 »).
 */
export function forgeSeasonKey(now: Date, rules?: EconomyRules): string {
  if (rules?.season) return rules.season.season.code;
  const p = parisParts(now);
  return `${p.year}-T${Math.floor((p.month - 1) / 3) + 1}`;
}

export interface ForgeStatus {
  cost: number;
  /** Coût d'une carte déjà tirée ; `cost` le multiplie si la carte n'a jamais été tirée. */
  baseCost: number;
  /** Déjà tirée en classique ? Sinon, coût × `forge.undiscoveredMultiplier` (retour #17). */
  discovered: boolean;
  /** Peut-on fabriquer maintenant ? Sinon, la raison. */
  allowed: boolean;
  reason: 'not_discovered' | 'season_limit' | 'not_enough_shards' | 'not_eligible' | null;
  /** Fabrications de la saison pour cette rareté, et la limite (`null` : pas de limite). */
  used: number;
  limit: number | null;
}

function seasonLimit(rules: EconomyRules, rarity: Rarity): number | null {
  const limits = rules.config['forge.seasonLimits'];
  return rarity === 'hof' ? limits.hof : rarity === 'final' ? limits.final : null;
}

async function status(
  tx: Tx | Db,
  userId: number,
  cardId: number,
  shards: number,
  rules: EconomyRules,
  now: Date,
): Promise<ForgeStatus & { rarity: Rarity }> {
  const [card] = await tx
    .select({ rarity: cards.rarity, gameStatus: games.status })
    .from(cards)
    .innerJoin(games, eq(games.id, cards.gameId))
    .where(eq(cards.id, cardId));
  if (!card) throw new ApiError(404, 'card_not_found');
  const rarity = card.rarity as Rarity;
  const baseCost = rules.config['forge.costs'][rarity];
  const limit = seasonLimit(rules, rarity);
  const { rows: used } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from forge_log
    where user_id = ${userId} and season_key = ${forgeSeasonKey(now, rules)} and rarity = ${rarity}
  `);
  // Découverte = déjà tirée au moins une fois en classique (la ligne reste même après
  // recyclage) ; une version Saison, d'une autre rareté, ne débloque pas la forge.
  const { rows: seen } = await tx.execute<{ ok: boolean }>(sql`
    select exists (select 1 from user_cards where user_id = ${userId} and card_id = ${cardId} and not forged and season_id is null) as ok
  `);
  // Retour #17 (bêta) : jamais tirée = fabricable aussi, plus cher ; les limites par saison
  // (1 Hall of Fame, 3 Boss finals) restent les mêmes, donc pas plus de cartes rares en jeu.
  const discovered = seen[0]!.ok;
  const cost = discovered
    ? baseCost
    : Math.round(baseCost * rules.config['forge.undiscoveredMultiplier'][rarity]);
  const base = { rarity, cost, baseCost, discovered, used: used[0]!.n, limit };
  // Lot coupé (`FEATURE_FORGE_ANY`, sauf admins) : seulement les cartes déjà tirées.
  const anyCard = discovered || (await featureForTx(tx, userId, 'FEATURE_FORGE_ANY'));
  const reason =
    card.gameStatus !== 'eligible'
      ? 'not_eligible'
      : !anyCard
        ? 'not_discovered'
        : limit !== null && base.used >= limit
          ? 'season_limit'
          : shards < cost
            ? 'not_enough_shards'
            : null;
  return { ...base, allowed: reason === null, reason };
}

export async function forgeStatus(
  db: Db,
  userId: number,
  cardId: number,
  rules: EconomyRules,
  now: Date,
): Promise<ForgeStatus> {
  const [user] = await db.select({ shards: users.shards }).from(users).where(eq(users.id, userId));
  const s = await status(db, userId, cardId, user?.shards ?? 0, rules, now);
  return {
    cost: s.cost,
    baseCost: s.baseCost,
    discovered: s.discovered,
    allowed: s.allowed,
    reason: s.reason,
    used: s.used,
    limit: s.limit,
  };
}

/**
 * Fabrique une carte (spec §26.7) : coût selon la rareté (doublé si jamais tirée), limites par
 * saison, carte liée au compte, finition normale, jamais recyclable. Une transaction : éclats,
 * journal (`currency_ledger`, `reason = 'forge'`), historique et exemplaire.
 */
export async function forgeCard(
  db: Db,
  userId: number,
  cardId: number,
  idempotencyKey: string,
  rules: EconomyRules,
  now: Date,
): Promise<{ cost: number; shards: number; replayed: boolean }> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [done] = await tx
      .select({ cost: forgeLog.cost })
      .from(forgeLog)
      .where(and(eq(forgeLog.userId, userId), eq(forgeLog.idempotencyKey, idempotencyKey)));
    if (done) return { cost: done.cost, shards: user.shards, replayed: true };

    const s = await status(tx, userId, cardId, user.shards, rules, now);
    if (!s.allowed) throw new ApiError(409, `forge_${s.reason}`);

    const shards = user.shards - s.cost;
    await tx.update(users).set({ shards }).where(eq(users.id, userId));
    await tx
      .insert(currencyLedger)
      .values({ userId, currency: 'shards', delta: -s.cost, reason: 'forge', refId: cardId });
    await tx.insert(forgeLog).values({
      userId,
      cardId,
      rarity: s.rarity,
      seasonKey: forgeSeasonKey(now, rules),
      cost: s.cost,
      idempotencyKey,
    });
    await tx.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, forged, first_obtained_at)
      values (${userId}, ${cardId}, 'normal', true, true, ${now})
      on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat)
      do update set quantity = user_cards.quantity + 1
    `);
    await trackMissions(tx, userId, [{ type: 'forged', rarity: s.rarity }], rules, now);
    return {
      cost: s.cost,
      shards: shards + (await missionBonus(tx, userId, shards)),
      replayed: false,
    };
  });
}

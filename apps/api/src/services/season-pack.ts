import { and, eq, sql } from 'drizzle-orm';
import {
  packOpenings,
  packTypes,
  seasonCards,
  seasonPacksDaily,
  userSeasons,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  PACK_SIZE,
  RARITY_KEYS,
  forcedMissingCards,
  parisDayKey,
  rarityRank,
  rollRarity,
  seasonDailyStock,
  addDist,
  distToSlotOdds,
  slotDistribution,
  zeroDist,
  type Rarity,
  type SlotOdds,
} from '@pixpedia/shared';
import { logDraw } from './draw-log';
import { ApiError } from '../errors';
import type { EconomyRules } from './economy';
import { trackMissions } from './missions';
import type { DrawnCard, OpenPackResult } from './open-pack';
import { onFactionSeasonPack } from './factions';
import { addSeasonXp, lockUserSeason, seasonContext } from './season';

/** Code du type de pack des packs de saison (une ligne `pack_types`, cartes liées). */
export const SEASON_PACK_CODE = 'season';

/**
 * Ouvre un pack de saison (spec §26.3) : pris sur le stock du jour (4 créneaux, perdus à
 * minuit) ou sur les packs bonus du passe. Taux de saison, 5 cartes du set, protection
 * anti-doublon sur le 1er pack du jour, Hall of Fame garanti tous les 120 packs. Cartes liées
 * (Édition Saison). Le résultat reste privé jusqu'à la révélation, comme pour tout pack.
 */
export async function openSeasonPack(
  deps: {
    db: Db;
    settings: Settings;
    randomInt: (max: number) => number;
    now: () => Date;
    rules: EconomyRules;
  },
  userId: number,
  idempotencyKey: string,
): Promise<OpenPackResult> {
  const { db, randomInt } = deps;
  const now = deps.now();
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [type] = await tx.select().from(packTypes).where(eq(packTypes.code, SEASON_PACK_CODE));
    if (!type) throw new ApiError(404, 'pack_type_not_found');

    const [previous] = await tx
      .select()
      .from(packOpenings)
      .where(and(eq(packOpenings.userId, userId), eq(packOpenings.idempotencyKey, idempotencyKey)));
    const base = {
      packsAvailable: user.packsAvailable,
      nextPackAt: null,
      pityCounter: user.pityCounter,
      shards: user.shards,
    };
    if (previous) {
      return {
        ...base,
        openingId: previous.id,
        cards: previous.cards as DrawnCard[],
        revealedCount: previous.revealedCount,
        replayed: true,
      };
    }

    const ctx = await seasonContext(tx, deps.settings, now);
    if (!ctx || !ctx.playing) throw new ApiError(409, 'no_season');
    const { season, eco } = ctx;
    const progress = await lockUserSeason(tx, userId, season.id);

    // Stock : packs du jour d'abord (ils disparaissent à minuit), puis packs bonus.
    const day = parisDayKey(now);
    await tx
      .insert(seasonPacksDaily)
      .values({ userId, seasonId: season.id, day })
      .onConflictDoNothing();
    const [daily] = await tx
      .select({ opened: seasonPacksDaily.opened })
      .from(seasonPacksDaily)
      .where(
        and(
          eq(seasonPacksDaily.userId, userId),
          eq(seasonPacksDaily.seasonId, season.id),
          eq(seasonPacksDaily.day, day),
        ),
      )
      .for('update');
    const stock = seasonDailyStock(eco['seasonPack.hours'], season, daily!.opened, now);
    const fromDaily = stock.available > 0;
    if (!fromDaily && progress.bonusPacks < 1) throw new ApiError(409, 'no_season_packs');

    // Set et collection de saison du joueur.
    const set = await tx
      .select({ cardId: seasonCards.cardId, rarity: seasonCards.rarity })
      .from(seasonCards)
      .where(eq(seasonCards.seasonId, season.id))
      .orderBy(seasonCards.drawIdx);
    const { rows: ownedRows } = await tx.execute<{ card_id: number }>(sql`
      select card_id from user_cards where user_id = ${userId} and season_id = ${season.id}
    `);
    const owned = new Set(ownedRows.map((r) => r.card_id));
    const byRarity = new Map<Rarity, number[]>();
    for (const c of set) {
      const list = byRarity.get(c.rarity as Rarity) ?? [];
      list.push(c.cardId);
      byRarity.set(c.rarity as Rarity, list);
    }
    const drawn: { cardId: number; rarity: Rarity }[] = [];
    const taken = (id: number) => drawn.some((d) => d.cardId === id);
    const pickMissing = (rarity: Rarity): number | null => {
      const missing = (byRarity.get(rarity) ?? []).filter((id) => !owned.has(id) && !taken(id));
      return missing.length ? missing[randomInt(missing.length)]! : null;
    };
    const pickAny = (rarity: Rarity): number | null => {
      const list = (byRarity.get(rarity) ?? []).filter((id) => !taken(id));
      return list.length ? list[randomInt(list.length)]! : null;
    };

    const forced =
      fromDaily && daily!.opened === 0
        ? forcedMissingCards(owned.size / Math.max(1, set.length), eco['seasonPack.antiDuplicate'])
        : 0;
    const guarantee = progress.packsSinceHof + 1 >= eco['seasonPack.hofGuaranteeEvery'];
    const odds = eco['seasonPack.odds'];
    // Journal (audit A3) : taux appliqués par emplacement et nombre attendu par rareté.
    const baseDist = slotDistribution(odds);
    const applied: SlotOdds[] = [];
    let expected = zeroDist();
    for (let slot = 0; slot < PACK_SIZE; slot++) {
      let rarity = rollRarity(odds, randomInt);
      let cardId: number | null = null;
      let guaranteed = false;
      if (slot === PACK_SIZE - 1 && guarantee) {
        // Garantie : un Hall of Fame qui manque, sinon un Boss final qui manque.
        for (const r of ['hof', 'final'] as const) {
          cardId = pickMissing(r);
          if (cardId) {
            rarity = r;
            guaranteed = true;
            break;
          }
        }
      } else if (slot < forced) {
        // Protection : rareté tirée normalement, puis une carte qui manque dans cette rareté
        // (sinon la rareté la plus proche) ; le Hall of Fame reste rare.
        const order = [...RARITY_KEYS].sort(
          (a, b) =>
            Math.abs(rarityRank(a) - rarityRank(rarity)) -
            Math.abs(rarityRank(b) - rarityRank(rarity)),
        );
        for (const r of order) {
          cardId = pickMissing(r);
          if (cardId) {
            rarity = r;
            break;
          }
        }
      }
      if (!cardId) {
        for (const r of [rarity, ...RARITY_KEYS.filter((x) => x !== rarity)]) {
          cardId = pickAny(r);
          if (cardId) {
            rarity = r;
            break;
          }
        }
      }
      if (!cardId) throw new ApiError(503, 'draw_pool_unavailable');
      if (guaranteed) {
        // Garantie tombée : un Hall of Fame (ou un Boss final) qui manque, à coup sûr.
        applied.push({ [rarity]: 100 });
        expected = addDist(expected, { ...zeroDist(), [rarity]: 1 });
      } else {
        applied.push(distToSlotOdds(baseDist));
        expected = addDist(expected, baseDist);
      }
      drawn.push({ cardId, rarity });
    }

    const { rows: games } = await tx.execute<{ id: number; game_id: number }>(sql`
      select id, game_id from cards where id = any(${sql.param(drawn.map((d) => d.cardId))}::int[])
    `);
    const gameOf = new Map(games.map((g) => [g.id, g.game_id]));
    const seen = new Set<number>();
    const result: DrawnCard[] = drawn
      .map((d, slot) => {
        const isNew = !owned.has(d.cardId) && !seen.has(d.cardId);
        seen.add(d.cardId);
        return {
          cardId: d.cardId,
          gameId: gameOf.get(d.cardId)!,
          rarity: d.rarity,
          finish: 'normal' as const,
          isBound: true,
          isNew,
          seasonId: season.id,
          slot,
        };
      })
      .sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity) || a.slot - b.slot)
      .map(({ slot: _slot, ...c }) => c);

    if (fromDaily) {
      await tx
        .update(seasonPacksDaily)
        .set({ opened: sql`${seasonPacksDaily.opened} + 1` })
        .where(
          and(
            eq(seasonPacksDaily.userId, userId),
            eq(seasonPacksDaily.seasonId, season.id),
            eq(seasonPacksDaily.day, day),
          ),
        );
    }
    const gotHof = drawn.some((d) => d.rarity === 'hof');
    await tx
      .update(userSeasons)
      .set({
        bonusPacks: fromDaily ? progress.bonusPacks : progress.bonusPacks - 1,
        packsOpened: progress.packsOpened + 1,
        packsSinceHof: gotHof ? 0 : progress.packsSinceHof + 1,
      })
      .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, season.id)));

    const [opening] = await tx
      .insert(packOpenings)
      .values({ userId, packTypeId: type.id, idempotencyKey, cards: result, openedAt: now })
      .returning({ id: packOpenings.id });
    await logDraw(tx, {
      openingId: opening!.id,
      userId,
      packTypeId: type.id,
      category: 'saison',
      odds: applied,
      published: { odds, hofGuaranteeEvery: eco['seasonPack.hofGuaranteeEvery'] },
      pool: Object.fromEntries([...byRarity].map(([r, list]) => [r, list.length])),
      result: drawn.map((d) => d.rarity),
      expected,
      pityBefore: progress.packsSinceHof,
      pityAfter: gotHof ? 0 : progress.packsSinceHof + 1,
      rule:
        forced > 0
          ? `anti-doublon (${forced} carte${forced > 1 ? 's' : ''} qui manque${forced > 1 ? 'nt' : ''})`
          : null,
      now,
    });
    await addSeasonXp(tx, userId, ctx, eco['pass.xp'].seasonPack, now);
    await onFactionSeasonPack(tx, userId, season, eco, now);
    await trackMissions(tx, userId, [{ type: 'season_pack_opened' }], deps.rules, now);

    return { ...base, openingId: opening!.id, cards: result, revealedCount: 0, replayed: false };
  });
}

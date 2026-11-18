import { and, eq, sql } from 'drizzle-orm';
import { packOpenings, packTypes, users, type Db, type Settings } from '@pixpedia/db';
import { rarityRank, type SlotOdds } from '@pixpedia/shared';
import { ApiError } from '../errors';
import { drawStandardCards } from './collection-pack';
import { logStandardDraw } from './draw-log';
import type { DrawnCard, OpenPackResult } from './open-pack';

/** Code du type de pack de clan (une ligne `pack_types`). */
export const CLAN_PACK_CODE = 'clan';

/**
 * Pack de clan (§25.6) : 5 cartes du catalogue classique aux taux du pack de clan, gagné dans le
 * coffre de la semaine, jamais acheté. Cartes toujours liées (règle JONUM : récompense de
 * clan jamais échangeable). Le tirage reste privé jusqu'à la révélation (règle anti-fuite).
 */
export async function openClanPack(
  deps: { db: Db; settings: Settings; randomInt: (max: number) => number; now: () => Date },
  userId: number,
  idempotencyKey: string,
): Promise<OpenPackResult> {
  const { db, randomInt } = deps;
  const now = deps.now();
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [type] = await tx.select().from(packTypes).where(eq(packTypes.code, CLAN_PACK_CODE));
    if (!type) throw new ApiError(404, 'pack_type_not_found');
    const base = {
      packsAvailable: user.packsAvailable,
      nextPackAt: null,
      pityCounter: user.pityCounter,
      shards: user.shards,
    };
    const [previous] = await tx
      .select()
      .from(packOpenings)
      .where(and(eq(packOpenings.userId, userId), eq(packOpenings.idempotencyKey, idempotencyKey)));
    if (previous) {
      return {
        ...base,
        openingId: previous.id,
        cards: previous.cards as DrawnCard[],
        revealedCount: previous.revealedCount,
        replayed: true,
      };
    }
    if (user.clanPacks < 1) throw new ApiError(409, 'no_clan_packs');
    const eco = (await deps.settings.economy(null)).clans.clanPack;
    const drawn = await drawStandardCards(tx, {
      size: eco.size,
      odds: eco.odds as SlotOdds,
      guaranteedRarity: eco.guaranteedRarity,
      excluded: new Set(),
      randomInt,
    });
    // « Nouvelle » : jamais eue en classique (une version Saison est un autre album).
    const { rows: ownedRows } = await tx.execute<{ card_id: number }>(sql`
      select distinct card_id from user_cards
      where user_id = ${userId} and season_id is null
        and card_id = any(${sql.param(drawn.map((d) => d.cardId))}::int[])
    `);
    const owned = new Set(ownedRows.map((r) => r.card_id));
    const cards: DrawnCard[] = drawn
      .map((d) => ({
        cardId: d.cardId,
        gameId: d.gameId,
        rarity: d.rarity,
        finish: 'normal' as const,
        isBound: true,
        isNew: !owned.has(d.cardId),
      }))
      .sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity));
    await tx
      .update(users)
      .set({ clanPacks: user.clanPacks - 1 })
      .where(eq(users.id, userId));
    const [opening] = await tx
      .insert(packOpenings)
      .values({ userId, packTypeId: type.id, idempotencyKey, cards, openedAt: now })
      .returning({ id: packOpenings.id });
    // Journal du tirage (audit A3) : raretés dans l'ordre des emplacements.
    await logStandardDraw(tx, {
      openingId: opening!.id,
      userId,
      packTypeId: type.id,
      category: 'clan',
      odds: eco.odds as SlotOdds,
      size: eco.size,
      guaranteed: eco.guaranteedRarity,
      result: drawn.map((d) => d.rarity),
      now,
    });
    return { ...base, openingId: opening!.id, cards, revealedCount: 0, replayed: false };
  });
}

import { and, eq, sql } from 'drizzle-orm';
import { packOpenings, packTypes, users, type Db, type Settings } from '@pixpedia/db';
import { rarityRank, type SlotOdds } from '@pixpedia/shared';
import { ApiError } from '../errors';
import { drawStandardCards } from './collection-pack';
import { logStandardDraw } from './draw-log';
import type { DrawnCard, OpenPackResult } from './open-pack';

/** Types de pack du parrainage (lignes `pack_types`, migration 0049). */
export const REFERRAL_PACK_CODE = 'referral';
export const WELCOME_PACK_CODE = 'welcome';
const KINDS = {
  referral: { code: REFERRAL_PACK_CODE, column: 'referralPacks', bound: false },
  welcome: { code: WELCOME_PACK_CODE, column: 'welcomePacks', bound: true },
} as const;

/**
 * Packs du parrainage (lot 8, §22) : 5 cartes aux taux du pack classique, gratuits, jamais
 * achetés. Pack de parrainage (parrain) : cartes libres, comme le pack gratuit. Pack de
 * bienvenue (filleul) : cartes **liées**, libérées au bout de `referral.welcomeBoundDays` jours
 * par le job `referrals`. Tirage privé jusqu'à la révélation (anti-fuite).
 */
export async function openReferralPack(
  kind: keyof typeof KINDS,
  deps: { db: Db; settings: Settings; randomInt: (max: number) => number; now: () => Date },
  userId: number,
  idempotencyKey: string,
): Promise<OpenPackResult> {
  const { db, randomInt } = deps;
  const now = deps.now();
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [type] = await tx.select().from(packTypes).where(eq(packTypes.code, KINDS[kind].code));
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
    if (user[KINDS[kind].column] < 1) throw new ApiError(409, 'no_referral_packs');
    const odds = (await deps.settings.economy(null))['classicPack.odds'];
    const drawn = await drawStandardCards(tx, {
      size: 5,
      odds: odds as SlotOdds,
      guaranteedRarity: 'starter',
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
        isBound: KINDS[kind].bound,
        isNew: !owned.has(d.cardId),
      }))
      .sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity));
    await tx
      .update(users)
      .set({ [KINDS[kind].column]: user[KINDS[kind].column] - 1 })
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
      category: 'parrainage',
      odds: odds as SlotOdds,
      size: 5,
      guaranteed: 'starter',
      result: drawn.map((d) => d.rarity),
      now,
    });
    return { ...base, openingId: opening!.id, cards, revealedCount: 0, replayed: false };
  });
}

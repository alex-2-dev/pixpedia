import { and, eq, gt, sql } from 'drizzle-orm';
import { packOpenings, packTypes, userSeasons, users, type Db, type Settings } from '@pixpedia/db';
import {
  RARITY_KEYS,
  guaranteedLastSlot,
  rarityRank,
  rollRarity,
  type Rarity,
  type SlotOdds,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import type { DrawnCard, OpenPackResult } from './open-pack';
import { logStandardDraw } from './draw-log';

/** Code du type de pack collection (une ligne `pack_types`, cartes liées). */
export const COLLECTION_PACK_CODE = 'collection';

/**
 * Pack collection (spec §26.3 bis, lot 3b) : 5 cartes du catalogue classique (jeux connus du
 * pack de base), jamais du set de la saison qui l'a donné, au moins une carte de la rareté
 * garantie (Combo), cartes liées. Pris sur les packs collection gagnés (paliers du set,
 * classement), même après la saison. Le tirage reste privé jusqu'à la révélation.
 */
export async function openCollectionPack(
  deps: { db: Db; settings: Settings; randomInt: (max: number) => number; now: () => Date },
  userId: number,
  idempotencyKey: string,
): Promise<OpenPackResult> {
  const { db, randomInt } = deps;
  const now = deps.now();
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [type] = await tx
      .select()
      .from(packTypes)
      .where(eq(packTypes.code, COLLECTION_PACK_CODE));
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

    // Stock : la plus ancienne saison qui a encore des packs collection.
    const [stock] = await tx
      .select()
      .from(userSeasons)
      .where(and(eq(userSeasons.userId, userId), gt(userSeasons.collectionPacks, 0)))
      .orderBy(userSeasons.seasonId)
      .limit(1)
      .for('update');
    if (!stock) throw new ApiError(409, 'no_collection_packs');
    const eco = await deps.settings.economy(stock.seasonId);
    const { size, guaranteedRarity } = eco.collectionPack;
    const odds = eco['classicPack.odds'] as SlotOdds;
    const { rows: excludedRows } = await tx.execute<{ card_id: number }>(sql`
      select card_id from season_cards where season_id = ${stock.seasonId}
    `);
    const { rows: ownedRows } = await tx.execute<{ card_id: number }>(sql`
      select distinct card_id from user_cards where user_id = ${userId} and season_id is null
    `);
    const owned = new Set(ownedRows.map((r) => r.card_id));
    const drawn = await drawStandardCards(tx, {
      size,
      odds,
      guaranteedRarity,
      excluded: new Set(excludedRows.map((r) => r.card_id)),
      randomInt,
    });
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
      .update(userSeasons)
      .set({ collectionPacks: stock.collectionPacks - 1 })
      .where(and(eq(userSeasons.userId, userId), eq(userSeasons.seasonId, stock.seasonId)));
    const [opening] = await tx
      .insert(packOpenings)
      .values({ userId, packTypeId: type.id, idempotencyKey, cards, openedAt: now })
      .returning({ id: packOpenings.id });
    // Journal du tirage (audit A3) : raretés dans l'ordre des emplacements.
    await logStandardDraw(tx, {
      openingId: opening!.id,
      userId,
      packTypeId: type.id,
      category: 'collection',
      odds,
      size,
      guaranteed: guaranteedRarity,
      result: drawn.map((d) => d.rarity),
      now,
    });
    return { ...base, openingId: opening!.id, cards, revealedCount: 0, replayed: false };
  });
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Tirage dans le pool du pack de base (jeux connus) : `size` cartes différentes, la dernière
 * d'au moins `guaranteedRarity` (raretés tirées en proportion de leurs taux), sans `excluded`.
 * Partagé par le pack collection et le pack de combat.
 */
export async function drawStandardCards(
  tx: Tx,
  opts: {
    size: number;
    odds: SlotOdds;
    guaranteedRarity: Rarity;
    excluded: ReadonlySet<number>;
    randomInt: (max: number) => number;
  },
): Promise<{ cardId: number; gameId: number; rarity: Rarity }[]> {
  const { size, odds, guaranteedRarity, excluded, randomInt } = opts;
  // Rareté garantie : tirée parmi les raretés au moins égales, en proportion de leurs taux
  // (même calcul que l'audit et la fiche publiée : shared `guaranteedLastSlot`).
  const guaranteedOdds = guaranteedLastSlot(odds, guaranteedRarity);

  const { rows: counts } = await tx.execute<{ rarity: Rarity; n: number }>(sql`
    select d.rarity, d.n from draw_pool_counts d
    join pack_types t on t.id = d.pack_type_id and t.code = 'standard'
  `);
  const countOf = new Map(counts.map((c) => [c.rarity, c.n]));
  // Requête indexée par tentative, mémorisée (charger tout le pool : ≈ 90 ms, mesuré le 05/12).
  const seen = new Map<string, { card_id: number; game_id: number } | undefined>();
  const cardAt = async (rarity: Rarity, idx: number) => {
    const key = `${rarity}:${idx}`;
    if (seen.has(key)) return seen.get(key);
    const { rows } = await tx.execute<{ card_id: number; game_id: number }>(sql`
      select p.card_id, c.game_id from draw_pool p
      join pack_types t on t.id = p.pack_type_id and t.code = 'standard'
      join cards c on c.id = p.card_id
      join games g on g.id = c.game_id
      where p.rarity = ${rarity} and p.idx = ${idx}
        -- Audit A3 : jeu retiré par la modération depuis le calcul de série → on retire au sort.
        and g.status = 'eligible'
    `);
    const row = rows[0]
      ? { card_id: Number(rows[0].card_id), game_id: rows[0].game_id }
      : undefined;
    seen.set(key, row);
    return row;
  };

  const drawn: { cardId: number; gameId: number; rarity: Rarity }[] = [];
  for (let slot = 0; slot < size; slot++) {
    const rolled = rollRarity(slot === size - 1 ? guaranteedOdds : odds, randomInt);
    // Rareté vide dans le pool : la plus proche, en descendant puis en montant.
    const order = [...RARITY_KEYS].sort(
      (a, b) =>
        Math.abs(rarityRank(a) - rarityRank(rolled)) - Math.abs(rarityRank(b) - rarityRank(rolled)),
    );
    let picked: { card_id: number; game_id: number; rarity: Rarity } | null = null;
    for (const rarity of order) {
      const n = countOf.get(rarity) ?? 0;
      if (!n) continue;
      for (let attempt = 0; attempt < 12 && !picked; attempt++) {
        const row = await cardAt(rarity, randomInt(n) + 1);
        if (row && !excluded.has(row.card_id) && !drawn.some((d) => d.cardId === row.card_id)) {
          picked = { ...row, rarity };
        }
      }
      if (picked) break;
    }
    if (!picked) throw new ApiError(503, 'draw_pool_unavailable');
    drawn.push({ cardId: picked.card_id, gameId: picked.game_id, rarity: picked.rarity });
  }
  return drawn;
}

import { and, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { cards, currencyLedger, recycleRequests, userCards, users, type Db } from '@pixpedia/db';
import {
  recycleCurrency,
  recycleValue,
  recyclableCopies,
  tradeableCopies,
  type Rarity,
} from '@pixpedia/shared';
import { ApiError } from '../errors';

/** Exemplaires d'une ligne de collection à transformer (carte, finition, liaison). */
export interface RecycleItem {
  cardId: number;
  finish: string;
  isBound: boolean;
  quantity: number;
}

export interface RecycleResult {
  copies: number;
  shardsGained: number;
  boundShardsGained: number;
  shards: number;
  boundShards: number;
  /** Même clé d'idempotence déjà traitée (double clic) : résultat d'origine, rien de recyclé. */
  replayed: boolean;
}

/**
 * Transforme des doublons en éclats (spec §5.6), dans une transaction tracée dans
 * `currency_ledger` (`reason = 'recycle'`). Jamais le dernier exemplaire, ni les doublons
 * marqués pour l'échange ou verrouillés, ni une Édition Arène ; une carte liée donne des
 * éclats liés. La clé d'idempotence protège des doubles clics.
 */
export async function recycle(
  db: Db,
  userId: number,
  items: RecycleItem[],
  idempotencyKey: string,
): Promise<RecycleResult> {
  return db.transaction(async (tx) => {
    const claimed = await tx
      .insert(recycleRequests)
      .values({ userId, idempotencyKey, result: {} })
      .onConflictDoNothing()
      .returning({ key: recycleRequests.idempotencyKey });
    if (!claimed.length) {
      const [done] = await tx
        .select({ result: recycleRequests.result })
        .from(recycleRequests)
        .where(
          and(
            eq(recycleRequests.userId, userId),
            eq(recycleRequests.idempotencyKey, idempotencyKey),
          ),
        );
      return { ...(done!.result as RecycleResult), replayed: true };
    }

    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');

    let copies = 0;
    const gained = { shards: 0, bound_shards: 0 };
    for (const item of items) {
      const where = and(
        eq(userCards.userId, userId),
        eq(userCards.cardId, item.cardId),
        eq(userCards.finish, item.finish),
        eq(userCards.isBound, item.isBound),
        sql`${userCards.eventId} is null`,
      );
      const [row] = await tx
        .select({
          quantity: userCards.quantity,
          forTrade: userCards.forTrade,
          locked: userCards.lockedQuantity,
          rarity: cards.rarity,
        })
        .from(userCards)
        .innerJoin(cards, eq(cards.id, userCards.cardId))
        .where(where)
        .for('update', { of: userCards });
      const available = row
        ? recyclableCopies({ ...row, isBound: item.isBound, finish: item.finish as never })
        : 0;
      if (item.quantity > available) throw new ApiError(409, 'not_enough_duplicates');

      const currency = recycleCurrency(item);
      const value = recycleValue(row!.rarity as Rarity, item.quantity);
      await tx
        .update(userCards)
        .set({ quantity: sql`${userCards.quantity} - ${item.quantity}` })
        .where(where);
      await tx
        .insert(currencyLedger)
        .values({ userId, currency, delta: value, reason: 'recycle', refId: item.cardId });
      copies += item.quantity;
      gained[currency] += value;
    }

    const result: RecycleResult = {
      copies,
      shardsGained: gained.shards,
      boundShardsGained: gained.bound_shards,
      shards: user.shards + gained.shards,
      boundShards: user.boundShards + gained.bound_shards,
      replayed: false,
    };
    await tx
      .update(users)
      .set({ shards: result.shards, boundShards: result.boundShards })
      .where(eq(users.id, userId));
    await tx
      .update(recycleRequests)
      .set({ result })
      .where(
        and(eq(recycleRequests.userId, userId), eq(recycleRequests.idempotencyKey, idempotencyKey)),
      );
    return result;
  });
}

export interface DuplicateItem extends RecycleItem {
  rarity: Rarity;
  /** Éclats gagnés en transformant tous les doublons transformables de la ligne. */
  value: number;
  currency: 'shards' | 'bound_shards';
}

/**
 * Doublons transformables du joueur (toujours un exemplaire gardé de chaque carte, finition et
 * liaison), éventuellement limités à certaines raretés (ex. Starter et Bonus seulement).
 */
export async function listDuplicates(db: Db, userId: number, rarities?: readonly Rarity[]) {
  const rows = await db
    .select({
      cardId: userCards.cardId,
      finish: userCards.finish,
      isBound: userCards.isBound,
      quantity: userCards.quantity,
      forTrade: userCards.forTrade,
      locked: userCards.lockedQuantity,
      rarity: cards.rarity,
    })
    .from(userCards)
    .innerJoin(cards, eq(cards.id, userCards.cardId))
    .where(
      and(
        eq(userCards.userId, userId),
        ne(userCards.finish, 'arena'),
        gt(userCards.quantity, 1),
        rarities?.length ? inArray(cards.rarity, [...rarities]) : undefined,
      ),
    );
  const items: DuplicateItem[] = rows
    .map((r) => {
      const quantity = recyclableCopies({ ...r, finish: r.finish as never });
      return {
        cardId: r.cardId,
        finish: r.finish,
        isBound: r.isBound,
        quantity,
        rarity: r.rarity as Rarity,
        value: recycleValue(r.rarity as Rarity, quantity),
        currency: recycleCurrency(r),
      };
    })
    .filter((i) => i.quantity > 0);
  const sum = (currency: DuplicateItem['currency']) =>
    items.filter((i) => i.currency === currency).reduce((a, i) => a + i.value, 0);
  return {
    items,
    copies: items.reduce((a, i) => a + i.quantity, 0),
    shards: sum('shards'),
    boundShards: sum('bound_shards'),
  };
}

/**
 * « Garder pour échange » : nombre de doublons d'une ligne libre marqués disponibles à
 * l'échange (V2). Jamais une carte liée, ni une Arène, ni le dernier exemplaire.
 */
export async function markForTrade(
  db: Db,
  userId: number,
  item: { cardId: number; finish: string; quantity: number },
) {
  return db.transaction(async (tx) => {
    const where = and(
      eq(userCards.userId, userId),
      eq(userCards.cardId, item.cardId),
      eq(userCards.finish, item.finish),
      eq(userCards.isBound, false),
      sql`${userCards.eventId} is null`,
    );
    const [row] = await tx
      .select({ quantity: userCards.quantity, locked: userCards.lockedQuantity })
      .from(userCards)
      .where(where)
      .for('update');
    const max = row ? tradeableCopies({ ...row, isBound: false, finish: item.finish as never }) : 0;
    if (item.quantity > max) throw new ApiError(409, 'not_tradeable');
    await tx.update(userCards).set({ forTrade: item.quantity }).where(where);
    return { forTrade: item.quantity, max };
  });
}

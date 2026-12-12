import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { cards, currencyLedger, recycleRequests, userCards, users, type Db } from '@pixpedia/db';
import {
  recycleCurrency,
  recyclableCopies,
  tradeableCopies,
  type Finish,
  type Rarity,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import {
  addRecycled,
  copiesWithinCap,
  lockRecycleWeek,
  recycleUnit,
  type EconomyRules,
} from './economy';
import { trackMissions } from './missions';

/** Exemplaires d'une ligne de collection à transformer (carte, finition, liaison). */
export interface RecycleItem {
  cardId: number;
  finish: string;
  isBound: boolean;
  combat: boolean;
  /** Variante VIP (pack abonné) : ligne à part, comme l'Édition Combat. */
  vip?: boolean;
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
  /** Plafond de la semaine atteint : une partie des doublons reste dans le classeur. */
  capped: boolean;
  weekly: { earned: number; cap: number | null };
}

const copyKey = (item: Pick<RecycleItem, 'cardId' | 'finish' | 'isBound' | 'combat' | 'vip'>) =>
  `${item.cardId}:${item.finish}:${item.isBound}:${item.combat}:${item.vip ?? false}`;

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
  opts: { rules: EconomyRules; now: Date },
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

    // Plafond hebdomadaire (spec §26.6) : au-delà, les doublons restent dans le classeur.
    const allowance = await lockRecycleWeek(tx, userId, opts.rules, opts.now);
    const requested = new Map<string, RecycleItem>();
    for (const item of items) {
      const key = copyKey(item);
      const previous = requested.get(key);
      if (previous) previous.quantity += item.quantity;
      else requested.set(key, { ...item });
    }
    const requestedItems = [...requested.values()];
    const cardIds = [...new Set(requestedItems.map((item) => item.cardId))];
    const rows = cardIds.length
      ? await tx
          .select({
            id: userCards.id,
            cardId: userCards.cardId,
            finish: userCards.finish,
            isBound: userCards.isBound,
            combat: userCards.combat,
            vip: userCards.vip,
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
              sql`${userCards.cardId} = any(${sql.param(cardIds)}::int[])`,
              isNull(userCards.eventId),
              eq(userCards.forged, false),
              isNull(userCards.seasonId),
            ),
          )
          .orderBy(asc(userCards.id))
          .for('update', { of: userCards })
      : [];
    const rowByKey = new Map(rows.map((row) => [copyKey(row), row]));
    let capped = false;
    let copies = 0;
    const gained = { shards: 0, bound_shards: 0 };
    const capAllowance = { ...allowance };
    const changes: {
      id: number;
      item: RecycleItem;
      quantity: number;
      currency: 'shards' | 'bound_shards';
      value: number;
    }[] = [];
    for (const item of requestedItems) {
      const row = rowByKey.get(copyKey(item));
      const available = row ? recyclableCopies({ ...row, finish: item.finish as Finish }) : 0;
      if (item.quantity > available) throw new ApiError(409, 'not_enough_duplicates');

      const currency = recycleCurrency(item);
      const unit = recycleUnit(opts.rules, row!.rarity as Rarity);
      const quantity = copiesWithinCap(capAllowance, unit, item.quantity);
      if (quantity < item.quantity) capped = true;
      if (quantity === 0) continue;
      const value = unit * quantity;
      capAllowance.earned += value;
      changes.push({ id: row!.id, item, quantity, currency, value });
      copies += quantity;
      gained[currency] += value;
    }
    if (copies === 0 && capped) throw new ApiError(409, 'recycle_cap_reached');
    const totalValue = changes.reduce((total, change) => total + change.value, 0);
    if (totalValue) await addRecycled(tx, userId, allowance, totalValue);
    for (let offset = 0; offset < changes.length; offset += 500) {
      const batch = changes.slice(offset, offset + 500);
      const values = sql.join(
        batch.map((change) => sql`(${change.id}::bigint, ${change.quantity}::integer)`),
        sql`, `,
      );
      await tx.execute(sql`
        update user_cards as owned
        set quantity = owned.quantity - requested.quantity
        from (values ${values}) as requested(id, quantity)
        where owned.id = requested.id
      `);
      await tx.insert(currencyLedger).values(
        batch.map(({ item, currency, value }) => ({
          userId,
          currency,
          delta: value,
          reason: 'recycle',
          refId: item.cardId,
        })),
      );
    }
    await trackMissions(tx, userId, [{ type: 'recycled', copies }], opts.rules, opts.now);

    const result: RecycleResult = {
      copies,
      shardsGained: gained.shards,
      boundShardsGained: gained.bound_shards,
      shards: user.shards + gained.shards,
      boundShards: user.boundShards + gained.bound_shards,
      replayed: false,
      capped,
      weekly: { earned: allowance.earned, cap: allowance.cap },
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

/**
 * Ligne de collection désignée par son identifiant (fiche carte) : clé carte, finition, liaison
 * et Combat lue en base. Refus si elle n'est pas au joueur, pas à cette carte, ou hors du
 * classeur recyclable (événement, forge, saison) : la clé seule viserait alors une autre ligne.
 */
export async function copyTarget(
  db: Db,
  userId: number,
  cardId: number,
  copyId: number,
): Promise<Pick<RecycleItem, 'cardId' | 'finish' | 'isBound' | 'combat' | 'vip'>> {
  const [copy] = await db
    .select({
      cardId: userCards.cardId,
      finish: userCards.finish,
      isBound: userCards.isBound,
      combat: userCards.combat,
      vip: userCards.vip,
      eventId: userCards.eventId,
      forged: userCards.forged,
      seasonId: userCards.seasonId,
    })
    .from(userCards)
    .where(and(eq(userCards.id, copyId), eq(userCards.userId, userId)));
  if (
    !copy ||
    copy.cardId !== cardId ||
    copy.eventId !== null ||
    copy.forged ||
    copy.seasonId !== null
  )
    throw new ApiError(409, 'not_enough_duplicates');
  return {
    cardId: copy.cardId,
    finish: copy.finish,
    isBound: copy.isBound,
    combat: copy.combat,
    vip: copy.vip,
  };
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
export async function listDuplicates(
  db: Db,
  userId: number,
  rarities: readonly Rarity[] | undefined,
  opts: { rules: EconomyRules; now: Date },
) {
  const rows = await db
    .select({
      cardId: userCards.cardId,
      finish: userCards.finish,
      isBound: userCards.isBound,
      combat: userCards.combat,
      vip: userCards.vip,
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
        isNull(userCards.eventId),
        eq(userCards.forged, false),
        isNull(userCards.seasonId),
        // Doublons d'une Édition Saison : des jetons de saison, jamais des éclats (§26.3).
        sql`${userCards.seasonId} is null`,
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
        combat: r.combat,
        vip: r.vip,
        quantity,
        rarity: r.rarity as Rarity,
        value: recycleUnit(opts.rules, r.rarity as Rarity) * quantity,
        currency: recycleCurrency(r),
      };
    })
    .filter((i) => i.quantity > 0);
  const sum = (currency: DuplicateItem['currency']) =>
    items.filter((i) => i.currency === currency).reduce((a, i) => a + i.value, 0);
  const allowance = await lockRecycleWeek(db, userId, opts.rules, opts.now);
  return {
    items,
    copies: items.reduce((a, i) => a + i.quantity, 0),
    shards: sum('shards'),
    boundShards: sum('bound_shards'),
    // Jauge « Recyclage cette semaine : 520 / 700 » (spec §26.6).
    weekly: { earned: allowance.earned, cap: allowance.cap },
  };
}

/**
 * « Garder pour échange » : nombre de doublons d'une ligne libre marqués disponibles à
 * l'échange (V2). Jamais une carte liée, ni une Arène, ni le dernier exemplaire.
 */
export async function markForTrade(
  db: Db,
  userId: number,
  item: { cardId: number; finish: string; combat: boolean; quantity: number },
) {
  return db.transaction(async (tx) => {
    const where = and(
      eq(userCards.userId, userId),
      eq(userCards.cardId, item.cardId),
      eq(userCards.finish, item.finish),
      eq(userCards.isBound, false),
      // Sans ce filtre, la ligne Combat de la même carte était modifiée en même temps.
      eq(userCards.combat, item.combat),
      sql`${userCards.eventId} is null`,
      eq(userCards.forged, false),
      isNull(userCards.seasonId),
      // Doublons d'une Édition Saison : des jetons de saison, jamais des éclats (§26.3).
      sql`${userCards.seasonId} is null`,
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

import { assertNoReferralTransfer } from './referral';
import { assertNotLinked } from './linked-accounts';
import { and, eq, sql } from 'drizzle-orm';
import { currencyLedger, marketListings, users, type Db, type Settings } from '@pixpedia/db';
import {
  marketFee,
  priceIssue,
  startOfParisDay,
  tradeOfferCopies,
  type Rarity,
} from '@pixpedia/shared';
import { applyLooks, loadCardViews } from '../cards';
import { ApiError } from '../errors';
import { notify } from './community';
import { giveCopy, takeCopy } from './copies';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

/**
 * Marché en coins (`FEATURE_MARKET`, §17.4-17.5). Seulement des doublons libres (jamais le
 * dernier exemplaire, ni carte liée, Arène, forgée, de saison ou d'événement). L'exemplaire
 * mis en vente quitte la collection (séquestre) ; il revient au vendeur à l'annulation ou à
 * l'expiration, ou part chez l'acheteur. Taxe retirée du jeu, aucun retrait en euros.
 */
const config = async (settings: Settings) => (await settings.economy(null)).market;

/** Annonces arrivées à expiration : l'exemplaire revient au vendeur. */
export async function expireListings(db: Db, now: Date) {
  const due = await db
    .select({ id: marketListings.id })
    .from(marketListings)
    .where(and(eq(marketListings.status, 'active'), sql`${marketListings.expiresAt} <= ${now}`))
    .limit(200);
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const [l] = await tx
        .update(marketListings)
        .set({ status: 'expired' })
        .where(and(eq(marketListings.id, id), eq(marketListings.status, 'active')))
        .returning();
      if (l) await giveCopy(tx, l.sellerId, l, now);
    });
  }
}

async function listedToday(db: Exec, userId: number, now: Date) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(marketListings)
    .where(
      and(
        eq(marketListings.sellerId, userId),
        sql`${marketListings.createdAt} >= ${startOfParisDay(now)}`,
      ),
    );
  return r?.n ?? 0;
}

export async function createListing(
  db: Db,
  settings: Settings,
  userId: number,
  input: { copyId: number; price: number },
  now: Date,
) {
  const cfg = await config(settings);
  await expireListings(db, now);
  const [u] = await db
    .select({ createdAt: users.createdAt, country: users.countryCode })
    .from(users)
    .where(eq(users.id, userId));
  if (now.getTime() - u!.createdAt.getTime() < cfg.accountAgeDays * 86_400_000) {
    throw new ApiError(409, 'market_account_too_new', { days: cfg.accountAgeDays });
  }
  // Pays où l'on ne peut pas gagner de coins (`country_features`) : pas de vente.
  const { rows: country } = await db.execute<{ can_earn_coins: boolean }>(
    sql`select can_earn_coins from country_features where country_code = ${u!.country}`,
  );
  if (country[0] && !country[0].can_earn_coins) throw new ApiError(403, 'market_country');
  const [active] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(marketListings)
    .where(and(eq(marketListings.sellerId, userId), eq(marketListings.status, 'active')));
  if ((active?.n ?? 0) >= cfg.maxActive) throw new ApiError(409, 'market_active_full');
  if ((await listedToday(db, userId, now)) >= cfg.dailyListings) {
    throw new ApiError(409, 'market_daily_limit');
  }
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{
      id: number;
      user_id: number;
      card_id: number;
      finish: string;
      combat: boolean;
      quantity: number;
      locked_quantity: number;
      is_bound: boolean;
      forged: boolean;
      season_id: number | null;
      event_id: number | null;
      rarity: Rarity;
    }>(sql`
      select uc.id, uc.user_id, uc.card_id, uc.finish, uc.combat, uc.quantity, uc.locked_quantity,
             uc.is_bound, uc.forged, uc.season_id, uc.event_id, c.rarity
      from user_cards uc join cards c on c.id = uc.card_id
      where uc.id = ${input.copyId} for update of uc
    `);
    const r = rows[0];
    const free =
      r &&
      r.user_id === userId &&
      tradeOfferCopies({
        quantity: r.quantity,
        lockedQuantity: r.locked_quantity,
        isBound: r.is_bound,
        finish: r.finish,
        forged: r.forged,
        seasonId: r.season_id,
        eventId: r.event_id,
      }) > 0;
    if (!r || !free) throw new ApiError(409, 'market_copy_unavailable');
    const issue = priceIssue(cfg, r.rarity, input.price);
    if (issue) throw new ApiError(409, 'market_price', { issue });
    const editionGameId = await takeCopy(tx, { id: Number(r.id), quantity: r.quantity });
    const [l] = await tx
      .insert(marketListings)
      .values({
        sellerId: userId,
        cardId: r.card_id,
        finish: r.finish,
        combat: r.combat,
        editionGameId,
        price: input.price,
        createdAt: now,
        expiresAt: new Date(now.getTime() + cfg.listingDays * 86_400_000),
      })
      .returning({ id: marketListings.id });
    return { id: l!.id, fee: marketFee(cfg, input.price) };
  });
}

/** Retrait d'une annonce par son vendeur : l'exemplaire revient dans sa collection. */
export async function cancelListing(db: Db, userId: number, id: number, now: Date) {
  await db.transaction(async (tx) => {
    const [l] = await tx
      .update(marketListings)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(marketListings.id, id),
          eq(marketListings.sellerId, userId),
          eq(marketListings.status, 'active'),
        ),
      )
      .returning();
    if (!l) throw new ApiError(404, 'listing_not_found');
    await giveCopy(tx, userId, l, now);
  });
}

/** Achat : coins de l'acheteur → vendeur (moins la taxe), exemplaire → acheteur, en un bloc. */
export async function buyListing(
  db: Db,
  settings: Settings,
  buyerId: number,
  id: number,
  now: Date,
) {
  const cfg = await config(settings);
  await expireListings(db, now);
  return db.transaction(async (tx) => {
    const [l] = await tx
      .select()
      .from(marketListings)
      .where(eq(marketListings.id, id))
      .for('update');
    if (!l || l.status !== 'active') throw new ApiError(404, 'listing_not_found');
    if (l.sellerId === buyerId) throw new ApiError(409, 'market_own_listing');
    await assertNoReferralTransfer(tx, settings, buyerId, l.sellerId, now);
    // Pas de vente entre comptes liés au même Discord (§25.3.1).
    await assertNotLinked(tx, buyerId, l.sellerId, 'market');
    const { rows: blocked } = await tx.execute(sql`
      select 1 from user_blocks where (blocker = ${buyerId} and blocked = ${l.sellerId})
        or (blocker = ${l.sellerId} and blocked = ${buyerId}) limit 1
    `);
    if (blocked.length) throw new ApiError(404, 'listing_not_found');
    const paid = await tx
      .update(users)
      .set({ coins: sql`${users.coins} - ${l.price}` })
      .where(and(eq(users.id, buyerId), sql`${users.coins} >= ${l.price}`))
      .returning({ coins: users.coins });
    if (!paid.length) throw new ApiError(409, 'not_enough_coins');
    const fee = marketFee(cfg, l.price);
    await tx
      .update(users)
      .set({ coins: sql`${users.coins} + ${l.price - fee}` })
      .where(eq(users.id, l.sellerId));
    await tx.insert(currencyLedger).values([
      { userId: buyerId, currency: 'coins', delta: -l.price, reason: 'market_buy', refId: l.id },
      {
        userId: l.sellerId,
        currency: 'coins',
        delta: l.price - fee,
        reason: 'market_sale',
        refId: l.id,
      },
    ]);
    await tx
      .update(marketListings)
      .set({ status: 'sold', buyerId, soldAt: now, fee })
      .where(eq(marketListings.id, id));
    await giveCopy(tx, buyerId, l, now);
    const { rows: name } = await tx.execute<{ name: string }>(sql`
      select g.name from cards c join games g on g.id = c.game_id where c.id = ${l.cardId}
    `);
    await notify(
      tx,
      l.sellerId,
      'market_sold',
      { card: name[0]?.name ?? null, coins: l.price - fee },
      now,
    );
    return { coins: paid[0]!.coins };
  });
}

type ListingRow = typeof marketListings.$inferSelect;
async function listingViews(db: Db, rows: (ListingRow & { seller?: string })[], viewer: number) {
  const views = await applyLooks(
    db,
    viewer,
    await loadCardViews(db, [...new Set(rows.map((r) => r.cardId))]),
  );
  return rows.flatMap((r) => {
    const v = views.get(r.cardId);
    return v
      ? [
          {
            ...v,
            listingId: r.id,
            finish: r.finish,
            combat: r.combat,
            price: r.price,
            seller: r.seller ?? null,
            status: r.status,
            createdAt: r.createdAt,
            expiresAt: r.expiresAt,
            soldAt: r.soldAt,
            fee: r.fee,
            mine: r.sellerId === viewer,
          },
        ]
      : [];
  });
}

const SORTS = {
  recent: sql`l.created_at desc`,
  price: sql`l.price asc, l.created_at desc`,
  priceDesc: sql`l.price desc, l.created_at desc`,
  rarity: sql`array_position(array['hof','final','boss','combo','bonus','starter'], c.rarity), l.price`,
} as const;

/** Annonces en cours (sans celles des joueurs bloqués), filtrées et paginées. */
export async function browse(
  db: Db,
  settings: Settings,
  viewer: number,
  q: { search?: string; rarity?: Rarity; cardId?: number; sort: keyof typeof SORTS; page: number },
  now: Date,
) {
  await expireListings(db, now);
  const size = 24;
  const words = (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const { rows } = await db.execute<ListingRow & { seller: string; total: number }>(sql`
    select l.id, l.seller_id as "sellerId", l.card_id as "cardId", l.finish, l.combat,
           l.edition_game_id as "editionGameId", l.price, l.status, l.created_at as "createdAt",
           l.expires_at as "expiresAt", l.buyer_id as "buyerId", l.sold_at as "soldAt", l.fee,
           u.username as seller, count(*) over ()::int as total
    from market_listings l join users u on u.id = l.seller_id
    join cards c on c.id = l.card_id join games g on g.id = c.game_id
    where l.status = 'active'
      ${q.rarity ? sql`and c.rarity = ${q.rarity}` : sql``}
      ${q.cardId ? sql`and l.card_id = ${q.cardId}` : sql``}
      ${sql.join(
        words.map(
          (w) => sql`and px_unaccent(lower(g.name)) like '%' || px_unaccent(lower(${w})) || '%'`,
        ),
        sql` `,
      )}
      and not exists (select 1 from user_blocks b where (b.blocker = ${viewer} and b.blocked = l.seller_id)
                                                   or (b.blocker = l.seller_id and b.blocked = ${viewer}))
    order by ${SORTS[q.sort]}
    limit ${size} offset ${(q.page - 1) * size}
  `);
  const [me] = await db.select({ coins: users.coins }).from(users).where(eq(users.id, viewer));
  return {
    rules: await config(settings),
    coins: me?.coins ?? 0,
    total: rows[0]?.total ?? 0,
    page: q.page,
    pageSize: size,
    listings: await listingViews(db, rows, viewer),
  };
}

/** Mes annonces : en cours, puis les 30 dernières terminées (vendues, retirées, expirées). */
export async function myListings(db: Db, settings: Settings, userId: number, now: Date) {
  await expireListings(db, now);
  const rows = await db
    .select()
    .from(marketListings)
    .where(eq(marketListings.sellerId, userId))
    .orderBy(sql`${marketListings.status} = 'active' desc, ${marketListings.createdAt} desc`)
    .limit(50);
  const { rows: bought } = await db.execute<ListingRow>(sql`
    select id, seller_id as "sellerId", card_id as "cardId", finish, combat, edition_game_id as "editionGameId",
           price, status, created_at as "createdAt", expires_at as "expiresAt", buyer_id as "buyerId",
           sold_at as "soldAt", fee
    from market_listings where buyer_id = ${userId} order by sold_at desc limit 30
  `);
  const [me] = await db.select({ coins: users.coins }).from(users).where(eq(users.id, userId));
  return {
    rules: await config(settings),
    coins: me?.coins ?? 0,
    listedToday: await listedToday(db, userId, now),
    active: await listingViews(
      db,
      rows.filter((r) => r.status === 'active'),
      userId,
    ),
    history: await listingViews(db, rows.filter((r) => r.status !== 'active').slice(0, 30), userId),
    bought: await listingViews(db, bought, userId),
  };
}

/** Fiche d'une carte : prix le plus bas, dernières ventes, exemplaires en circulation (§17.5). */
export async function cardMarket(db: Db, cardId: number) {
  const { rows } = await db.execute<{ price: number; sold_at: Date }>(sql`
    select price, sold_at from market_listings
    where card_id = ${cardId} and status = 'sold' order by sold_at desc limit 20
  `);
  const { rows: stats } = await db.execute<{
    lowest: number | null;
    listed: number;
    circulation: number;
  }>(sql`
    select (select min(price) from market_listings where card_id = ${cardId} and status = 'active') as lowest,
           (select count(*)::int from market_listings where card_id = ${cardId} and status = 'active') as listed,
           (select coalesce(sum(quantity), 0)::int from user_cards where card_id = ${cardId} and season_id is null) as circulation
  `);
  return {
    lowest: stats[0]!.lowest,
    listed: stats[0]!.listed,
    circulation: stats[0]!.circulation,
    sales: rows.map((r) => ({ price: r.price, soldAt: r.sold_at })),
  };
}

import { and, eq, sql } from 'drizzle-orm';
import { tradeItems, trades, users, type Db, type Settings } from '@pixpedia/db';
import {
  parisDayKey,
  profileVisibility,
  startOfParisDay,
  tradeIssues,
  tradeOfferCopies,
  type Rarity,
} from '@pixpedia/shared';
import { applyLooks, loadCardViews } from '../cards';
import { ApiError } from '../errors';
import { findUser, isBlocked, notify, profileSettings, relationOf } from './community';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

const config = async (settings: Settings) => (await settings.economy(null)).trades;

type CopyRow = {
  id: number;
  user_id: number;
  card_id: number;
  finish: string;
  combat: boolean;
  quantity: number;
  locked_quantity: number;
  for_trade: number;
  is_bound: boolean;
  forged: boolean;
  season_id: number | null;
  event_id: number | null;
  rarity: Rarity;
};

const tradeable = (r: CopyRow) =>
  tradeOfferCopies({
    quantity: r.quantity,
    lockedQuantity: r.locked_quantity,
    isBound: r.is_bound,
    finish: r.finish,
    forged: r.forged,
    seasonId: r.season_id,
    eventId: r.event_id,
  });

async function copies(db: Exec, ids: number[], lock = false) {
  if (!ids.length) return [];
  const { rows } = await db.execute<CopyRow>(sql`
    select uc.id, uc.user_id, uc.card_id, uc.finish, uc.combat, uc.quantity, uc.locked_quantity,
           uc.for_trade, uc.is_bound, uc.forged, uc.season_id, uc.event_id, c.rarity
    from user_cards uc join cards c on c.id = uc.card_id
    where uc.id = any(${sql.param(ids)}::bigint[])
    order by uc.id
    ${lock ? sql`for update of uc` : sql``}
  `);
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

/** Combien de fois chaque exemplaire est demandé, comparé à ce qui peut partir. */
function checkCopies(rows: CopyRow[], ids: number[], owner: number) {
  const want = new Map<number, number>();
  for (const id of ids) want.set(id, (want.get(id) ?? 0) + 1);
  for (const [id, n] of want) {
    const r = rows.find((x) => x.id === id);
    if (!r || r.user_id !== owner || tradeable(r) < n) return false;
  }
  return true;
}

/** Doublons échangeables d'un joueur, avec leur vue de carte (pickers « Je donne / Je reçois »). */
export async function tradeableOf(db: Db, ownerId: number, viewerLooks: number) {
  const { rows } = await db.execute<CopyRow>(sql`
    select uc.id, uc.user_id, uc.card_id, uc.finish, uc.combat, uc.quantity, uc.locked_quantity,
           uc.for_trade, uc.is_bound, uc.forged, uc.season_id, uc.event_id, c.rarity
    from user_cards uc join cards c on c.id = uc.card_id
    where uc.user_id = ${ownerId} and uc.quantity > 1 and not uc.is_bound and not uc.forged
      and uc.season_id is null and uc.event_id is null and uc.finish <> 'arena'
    order by array_position(array['hof','final','boss','combo','bonus','starter'], c.rarity), uc.card_id
  `);
  const list = rows.map((r) => ({ ...r, id: Number(r.id) })).filter((r) => tradeable(r) > 0);
  const views = await applyLooks(
    db,
    viewerLooks,
    await loadCardViews(db, [...new Set(list.map((r) => r.card_id))]),
  );
  return list.flatMap((r) => {
    const v = views.get(r.card_id);
    return v
      ? [
          {
            ...v,
            copyId: r.id,
            finish: r.finish,
            combat: r.combat,
            available: tradeable(r),
            marked: r.for_trade > 0,
          },
        ]
      : [];
  });
}

async function expire(db: Exec, now: Date) {
  await db
    .update(trades)
    .set({ status: 'expired', decidedAt: now })
    .where(and(eq(trades.status, 'pending'), sql`${trades.expiresAt} <= ${now}`));
}

async function acceptedToday(db: Exec, userId: number, now: Date) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(trades)
    .where(
      and(
        eq(trades.status, 'accepted'),
        sql`(${trades.fromUser} = ${userId} or ${trades.toUser} = ${userId})`,
        sql`${trades.decidedAt} >= ${startOfParisDay(now)}`,
      ),
    );
  return r?.n ?? 0;
}

async function assertOldEnough(db: Exec, ids: number[], days: number, now: Date) {
  const { rows } = await db.execute<{ young: boolean }>(sql`
    select bool_or(created_at > ${new Date(now.getTime() - days * 86_400_000)}) as young
    from users where id = any(${sql.param(ids)}::int[])
  `);
  if (rows[0]?.young) throw new ApiError(409, 'trade_account_too_new', { days });
}

export async function createTrade(
  db: Db,
  settings: Settings,
  fromId: number,
  input: { to: string; give: number[]; take: number[] },
  now: Date,
) {
  const cfg = await config(settings);
  await expire(db, now);
  const target = await findUser(db, input.to);
  if (!target || target.id === fromId || (await isBlocked(db, fromId, target.id))) {
    throw new ApiError(404, 'player_not_found');
  }
  // Proposer suppose de voir les cartes de l'autre : son profil doit nous être ouvert.
  const relation = await relationOf(db, fromId, target.id);
  const p = await profileSettings(db, target.id);
  if (profileVisibility(p.privacy, relation) !== 'full')
    throw new ApiError(404, 'player_not_found');
  await assertOldEnough(db, [fromId, target.id], cfg.accountAgeDays, now);
  const [pending] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(trades)
    .where(and(eq(trades.fromUser, fromId), eq(trades.status, 'pending')));
  if ((pending?.n ?? 0) >= cfg.maxPending) throw new ApiError(409, 'trade_pending_full');

  const rows = await copies(db, [...new Set([...input.give, ...input.take])]);
  if (!checkCopies(rows, input.give, fromId) || !checkCopies(rows, input.take, target.id)) {
    throw new ApiError(409, 'trade_copy_unavailable');
  }
  const rarity = (id: number) => rows.find((r) => r.id === id)!.rarity;
  const issues = tradeIssues(cfg, input.give.map(rarity), input.take.map(rarity));
  if (issues.length) throw new ApiError(409, 'trade_invalid', { issues });

  const [me] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, fromId));
  return db.transaction(async (tx) => {
    const [t] = await tx
      .insert(trades)
      .values({
        fromUser: fromId,
        toUser: target.id,
        createdAt: now,
        expiresAt: new Date(now.getTime() + cfg.expiryHours * 3_600_000),
      })
      .returning({ id: trades.id });
    const item = (side: 'give' | 'take', copyId: number, idx: number) => {
      const r = rows.find((x) => x.id === copyId)!;
      return {
        tradeId: t!.id,
        side,
        idx,
        copyId,
        cardId: r.card_id,
        finish: r.finish,
        combat: r.combat,
      };
    };
    await tx
      .insert(tradeItems)
      .values([
        ...input.give.map((c, i) => item('give', c, i)),
        ...input.take.map((c, i) => item('take', c, i)),
      ]);
    await notify(tx, target.id, 'trade_offer', { from: me!.username, tradeId: t!.id }, now);
    return { id: t!.id };
  });
}

/** Un exemplaire passe de `from` à `to` (même carte, finition, édition Combat ; libre). */
async function moveOne(tx: Tx, src: CopyRow, toUser: number, now: Date) {
  // Édition tirée (remake…) : l'original part d'abord, sinon l'édition que le déclencheur
  // `trim_user_card_editions` retire quand la quantité baisse (la plus nombreuse).
  const { rows: eds } = await tx.execute<{ game_id: number; quantity: number }>(sql`
    select game_id, quantity from user_card_editions where user_card_id = ${src.id}
    order by quantity desc, game_id
  `);
  const noted = eds.reduce((a, e) => a + e.quantity, 0);
  const edition = src.quantity - noted > 0 ? null : (eds[0] ?? null);
  await tx.execute(sql`
    update user_cards set quantity = quantity - 1,
      for_trade = least(for_trade, greatest(0, quantity - 2 - locked_quantity))
    where id = ${src.id}
  `);
  const { rows } = await tx.execute<{ id: number }>(sql`
    insert into user_cards (user_id, card_id, finish, is_bound, combat, first_obtained_at)
    values (${toUser}, ${src.card_id}, ${src.finish}, false, ${src.combat}, ${now})
    on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat)
    do update set quantity = user_cards.quantity + 1
    returning id
  `);
  if (edition) {
    await tx.execute(sql`
      insert into user_card_editions (user_card_id, game_id) values (${rows[0]!.id}, ${edition.game_id})
      on conflict (user_card_id, game_id) do update set quantity = user_card_editions.quantity + 1
    `);
    await tx.execute(sql`
      insert into user_edition_unlocks (user_id, card_id, game_id, unlocked_at)
      values (${toUser}, ${src.card_id}, ${edition.game_id}, ${now}) on conflict do nothing
    `);
  }
}

/**
 * Acceptation : tout ou rien, dans une transaction. Les exemplaires sont revérifiés (et
 * verrouillés) : si l'un n'est plus là, l'échange échoue et rien ne bouge.
 */
export async function acceptTrade(
  db: Db,
  settings: Settings,
  userId: number,
  id: number,
  now: Date,
) {
  const cfg = await config(settings);
  await expire(db, now);
  const outcome = await db.transaction(async (tx) => {
    const [t] = await tx.select().from(trades).where(eq(trades.id, id)).for('update');
    if (!t || t.toUser !== userId) throw new ApiError(404, 'trade_not_found');
    if (t.status !== 'pending') throw new ApiError(409, `trade_${t.status}`);
    if (await isBlocked(tx, t.fromUser, t.toUser)) {
      throw new ApiError(404, 'trade_not_found');
    }
    // Le joueur qui accepte d'abord : son message d'erreur est le plus utile.
    for (const u of [t.toUser, t.fromUser]) {
      if ((await acceptedToday(tx, u, now)) >= cfg.dailyLimit) {
        throw new ApiError(409, u === userId ? 'trade_daily_limit' : 'trade_daily_limit_other');
      }
    }
    const items = await tx.select().from(tradeItems).where(eq(tradeItems.tradeId, id));
    const give = items.filter((i) => i.side === 'give').map((i) => i.copyId ?? 0);
    const take = items.filter((i) => i.side === 'take').map((i) => i.copyId ?? 0);
    const rows = await copies(tx, [...new Set([...give, ...take])], true);
    if (!checkCopies(rows, give, t.fromUser) || !checkCopies(rows, take, t.toUser)) {
      return 'failed' as const;
    }
    for (const c of give)
      await moveOne(
        tx,
        rows.find((r) => r.id === c)!,
        t.toUser,
        now,
      );
    for (const c of take)
      await moveOne(
        tx,
        rows.find((r) => r.id === c)!,
        t.fromUser,
        now,
      );
    await tx.update(trades).set({ status: 'accepted', decidedAt: now }).where(eq(trades.id, id));
    const [me] = await tx
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, userId));
    await notify(tx, t.fromUser, 'trade_accepted', { from: me!.username, tradeId: id }, now);
    return 'accepted' as const;
  });
  if (outcome === 'failed') {
    await db.update(trades).set({ status: 'failed', decidedAt: now }).where(eq(trades.id, id));
    throw new ApiError(409, 'trade_copy_unavailable');
  }
  return { status: outcome, day: parisDayKey(now) };
}

/** Refus (joueur sollicité) ou annulation (proposant). */
export async function closeTrade(db: Db, userId: number, id: number, now: Date) {
  await expire(db, now);
  const [t] = await db.select().from(trades).where(eq(trades.id, id));
  if (!t || (t.toUser !== userId && t.fromUser !== userId))
    throw new ApiError(404, 'trade_not_found');
  if (t.status !== 'pending') return;
  const declined = t.toUser === userId;
  await db
    .update(trades)
    .set({ status: declined ? 'declined' : 'cancelled', decidedAt: now })
    .where(and(eq(trades.id, id), eq(trades.status, 'pending')));
  if (declined) {
    const [me] = await db
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, userId));
    await notify(db, t.fromUser, 'trade_declined', { from: me!.username, tradeId: id }, now);
  }
}

/** Échanges du joueur : reçus et envoyés en attente, puis les 20 derniers terminés. */
export async function listTrades(db: Db, settings: Settings, userId: number, now: Date) {
  const cfg = await config(settings);
  await expire(db, now);
  const { rows } = await db.execute<{
    id: number;
    from_user: number;
    from_name: string;
    to_name: string;
    status: string;
    created_at: Date;
    expires_at: Date;
    decided_at: Date | null;
  }>(sql`
    select t.id, t.from_user, f.username as from_name, u.username as to_name, t.status,
           t.created_at, t.expires_at, t.decided_at
    from trades t join users f on f.id = t.from_user join users u on u.id = t.to_user
    where t.from_user = ${userId} or t.to_user = ${userId}
    order by (t.status = 'pending') desc, t.created_at desc limit 40
  `);
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? await db
        .select()
        .from(tradeItems)
        .where(sql`${tradeItems.tradeId} = any(${sql.param(ids)}::int[])`)
        .orderBy(tradeItems.side, tradeItems.idx)
    : [];
  const views = await loadCardViews(db, [...new Set(items.map((i) => i.cardId))]);
  const view = (r: (typeof rows)[number]) => {
    const mine = items.filter((i) => i.tradeId === r.id);
    const card = (i: (typeof items)[number]) => ({
      ...views.get(i.cardId)!,
      finish: i.finish,
      combat: i.combat,
    });
    return {
      id: r.id,
      from: r.from_name,
      to: r.to_name,
      outgoing: r.from_user === userId,
      status: r.status,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      decidedAt: r.decided_at,
      give: mine.filter((i) => i.side === 'give').map(card),
      take: mine.filter((i) => i.side === 'take').map(card),
    };
  };
  return {
    rules: cfg,
    acceptedToday: await acceptedToday(db, userId, now),
    pending: rows.filter((r) => r.status === 'pending').map(view),
    history: rows
      .filter((r) => r.status !== 'pending')
      .slice(0, 20)
      .map(view),
  };
}

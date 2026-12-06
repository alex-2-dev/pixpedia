import { and, eq, sql } from 'drizzle-orm';
import { tradeItems, trades, users, type Db, type Settings } from '@pixpedia/db';
import {
  linkedTradeOk,
  parisDayKey,
  profileVisibility,
  startOfParisDay,
  tradeIssues,
  tradeNeedsConfirm,
  tradeOfferCopies,
  type Rarity,
} from '@pixpedia/shared';
import { applyLooks, loadCardViews } from '../cards';
import { checkConfirm, issueConfirm } from '../auth/confirm';
import { ApiError } from '../errors';
import { giveCopy, takeCopy } from './copies';
import { findUser, isBlocked, notify, profileSettings, relationOf } from './community';
import { areLinked } from './linked-accounts';
import { assertNoReferralTransfer } from './referral';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

const config = async (settings: Settings) => (await settings.economy(null)).trades;

export type CopyRow = {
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

export async function copies(db: Exec, ids: number[], lock = false) {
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

/**
 * Comptes liés (§25.3.1) : chaque exemplaire cédé doit être un doublon de l'édition échangée.
 * Les échanges n'acceptent déjà que des doublons libres ; la règle est vérifiée à part pour
 * rester vraie si les échanges s'ouvrent un jour à d'autres exemplaires.
 */
async function assertLinkedTrade(db: Exec, a: number, b: number, rows: CopyRow[], ids: number[]) {
  if (!(await areLinked(db, a, b))) return;
  const given = new Map<number, number>();
  for (const id of ids) given.set(id, (given.get(id) ?? 0) + 1);
  const side = [...given].map(([id, n]) => {
    const r = rows.find((x) => x.id === id)!;
    return { quantity: r.quantity, given: n, lockedQuantity: r.locked_quantity };
  });
  if (!linkedTradeOk(side)) throw new ApiError(409, 'linked_trade');
}

/** Combien de fois chaque exemplaire est demandé, comparé à ce qui peut partir. */
export function checkCopies(rows: CopyRow[], ids: number[], owner: number) {
  const want = new Map<number, number>();
  for (const id of ids) want.set(id, (want.get(id) ?? 0) + 1);
  for (const [id, n] of want) {
    const r = rows.find((x) => x.id === id);
    if (!r || r.user_id !== owner || tradeable(r) < n) return false;
  }
  return true;
}

/** Doublons échangeables d'un joueur, avec leur vue de carte (pickers « Je donne / Je reçois »). */
export async function tradeableOf(
  db: Db,
  ownerId: number,
  viewerLooks: number,
  /** Joueur qui regarde : « tu en as N » sur la fiche en grand. */
  viewerId = viewerLooks,
) {
  const { rows } = await db.execute<CopyRow>(sql`
    select uc.id, uc.user_id, uc.card_id, uc.finish, uc.combat, uc.quantity, uc.locked_quantity,
           uc.for_trade, uc.is_bound, uc.forged, uc.season_id, uc.event_id, c.rarity
    from user_cards uc join cards c on c.id = uc.card_id
    where uc.user_id = ${ownerId} and uc.quantity > 1 and not uc.is_bound and not uc.forged
      and uc.season_id is null and uc.event_id is null and uc.finish <> 'arena'
    order by array_position(array['hof','final','boss','combo','bonus','starter'], c.rarity), uc.card_id
  `);
  const list = rows.map((r) => ({ ...r, id: Number(r.id) })).filter((r) => tradeable(r) > 0);
  const ids = [...new Set(list.map((r) => r.card_id))];
  const views = await applyLooks(db, viewerLooks, await loadCardViews(db, ids));
  // Combien le joueur qui regarde en possède déjà (fiche en grand).
  const owned = await ownedCounts(db, viewerId, ids);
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
            owned: owned.get(r.card_id) ?? 0,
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

export async function assertOldEnough(db: Exec, ids: number[], days: number, now: Date) {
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
  await assertNoReferralTransfer(db, settings, fromId, target.id, now);
  const [pending] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(trades)
    .where(and(eq(trades.fromUser, fromId), eq(trades.status, 'pending')));
  if ((pending?.n ?? 0) >= cfg.maxPending) throw new ApiError(409, 'trade_pending_full');

  const rows = await copies(db, [...new Set([...input.give, ...input.take])]);
  if (!checkCopies(rows, input.give, fromId) || !checkCopies(rows, input.take, target.id)) {
    throw new ApiError(409, 'trade_copy_unavailable');
  }
  await assertLinkedTrade(db, fromId, target.id, rows, [...input.give, ...input.take]);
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
  const editionGameId = await takeCopy(tx, src);
  await giveCopy(
    tx,
    toUser,
    { cardId: src.card_id, finish: src.finish, combat: src.combat, editionGameId },
    now,
  );
}

/**
 * Acceptation : tout ou rien, dans une transaction. Les exemplaires sont revérifiés (et
 * verrouillés) : si l'un n'est plus là, l'échange échoue et rien ne bouge.
 */
/**
 * Confirmation renforcée (04/12) : `session` signe le jeton ; `token` et `username` (pseudo de
 * l'autre joueur retapé) viennent du deuxième appel.
 */
export interface TradeConfirm {
  session: string;
  token?: string;
  username?: string;
}

export async function acceptTrade(
  db: Db,
  settings: Settings,
  userId: number,
  id: number,
  now: Date,
  confirm: TradeConfirm,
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
    await assertLinkedTrade(tx, t.fromUser, t.toUser, rows, [...give, ...take]);
    // Celui qui accepte cède le côté `take` : au-dessus du seuil, il confirme avec le pseudo.
    const given = take.map((c) => rows.find((r) => r.id === c)!.rarity);
    if (tradeNeedsConfirm(cfg, given)) {
      const [partner] = await tx
        .select({ username: users.username })
        .from(users)
        .where(eq(users.id, t.fromUser));
      const scope = `trade:${userId}:${id}`;
      const ask = () =>
        new ApiError(428, 'trade_confirm_required', {
          confirm: issueConfirm(confirm.session, scope, now),
          partner: partner!.username,
        });
      if (!confirm.token) throw ask();
      const check = checkConfirm(confirm.session, scope, confirm.token, now);
      if (check === 'invalid') throw ask();
      if (check === 'too_soon') throw new ApiError(409, 'trade_confirm_too_soon');
      if (confirm.username?.trim().toLowerCase() !== partner!.username.toLowerCase()) {
        throw new ApiError(409, 'trade_confirm_username');
      }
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
  const cardIds = [...new Set(items.map((i) => i.cardId))];
  const views = await loadCardViews(db, cardIds);
  // Exemplaires classiques que le joueur possède de chaque carte (fiche en grand, retours B5).
  const owned = await ownedCounts(db, userId, cardIds);
  const view = (r: (typeof rows)[number]) => {
    const mine = items.filter((i) => i.tradeId === r.id);
    const card = (i: (typeof items)[number]) => ({
      ...views.get(i.cardId)!,
      finish: i.finish,
      combat: i.combat,
      owned: owned.get(i.cardId) ?? 0,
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

/** Exemplaires classiques possédés par le joueur, par carte. */
export async function ownedCounts(db: Db, userId: number, cardIds: number[]) {
  if (!cardIds.length) return new Map<number, number>();
  const { rows } = await db.execute<{ card_id: number; n: number }>(sql`
    select card_id, sum(quantity)::int as n from user_cards
    where user_id = ${userId} and season_id is null and card_id = any(${sql.param(cardIds)}::int[])
    group by card_id
  `);
  return new Map(rows.map((r) => [Number(r.card_id), Number(r.n)]));
}

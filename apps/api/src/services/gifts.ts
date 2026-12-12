import { eq, sql } from 'drizzle-orm';
import { enqueueBotEvent, giftItems, gifts, users, type Db, type Settings } from '@pixpedia/db';
import { profileVisibility, startOfParisDay, tradeNeedsConfirm } from '@pixpedia/shared';
import { loadCardViews } from '../cards';
import { checkConfirm, issueConfirm } from '../auth/confirm';
import { ApiError } from '../errors';
import { giveCopy, takeCopy } from './copies';
import { findUser, isBlocked, notify, profileSettings, relationOf } from './community';
import { areLinked } from './linked-accounts';
import { assertNoReferralTransfer } from './referral';
import { assertOldEnough, checkCopies, copies, ownedCounts, type TradeConfirm } from './trades';

type Exec = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Dons de cartes (`FEATURE_GIFTS`, décision d'Alexis du 06/12, remplace l'interdit du §25.8) :
 * des doublons libres offerts sans contrepartie, reçus tout de suite (pas d'acceptation).
 * Garde-fous des échanges, réglages `trades` : ancienneté des deux comptes, profil ouvert, pas
 * de blocage, parrainage récent, cartes par don (`maxCardsPerSide`), dons du jour envoyés ou
 * reçus (`dailyLimit`), pseudo retapé à partir de `confirmFromRarity`. Jamais entre comptes
 * liés (sinon un joueur se ferait des dons à lui-même).
 */

const config = async (settings: Settings) => (await settings.economy(null)).trades;

/** Dons du jour (heure de Paris) envoyés ou reçus par le joueur. */
async function giftsToday(db: Exec, userId: number, now: Date) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from gifts
    where (from_user = ${userId} or to_user = ${userId}) and created_at >= ${startOfParisDay(now)}
      and from_user is not null -- les dons de l'équipe ne comptent pas dans la limite du jour
  `);
  return rows[0]?.n ?? 0;
}

export async function sendGift(
  db: Db,
  settings: Settings,
  fromId: number,
  input: { to: string; give: number[] },
  now: Date,
  confirm: TradeConfirm,
) {
  const cfg = await config(settings);
  const target = await findUser(db, input.to);
  if (!target || target.id === fromId || (await isBlocked(db, fromId, target.id))) {
    throw new ApiError(404, 'player_not_found');
  }
  const relation = await relationOf(db, fromId, target.id);
  const p = await profileSettings(db, target.id);
  if (profileVisibility(p.privacy, relation) !== 'full')
    throw new ApiError(404, 'player_not_found');
  if (await areLinked(db, fromId, target.id)) throw new ApiError(409, 'gift_linked');
  await assertOldEnough(db, [fromId, target.id], cfg.accountAgeDays, now);
  await assertNoReferralTransfer(db, settings, fromId, target.id, now);
  if (input.give.length > cfg.maxCardsPerSide) throw new ApiError(409, 'gift_too_many');

  const giftId = await db.transaction(async (tx) => {
    // Verrou des deux comptes, toujours dans le même ordre (pas d'interblocage) : des dons
    // simultanés ne dépassent la limite du jour ni du donneur ni du destinataire.
    await tx.execute(sql`
      select id from users where id = any(${sql.param([fromId, target.id])}::int[])
      order by id for update
    `);
    for (const u of [fromId, target.id]) {
      if ((await giftsToday(tx, u, now)) >= cfg.dailyLimit) {
        throw new ApiError(409, u === fromId ? 'gift_daily_limit' : 'gift_daily_limit_other');
      }
    }
    const rows = await copies(tx, [...new Set(input.give)], true);
    if (!checkCopies(rows, input.give, fromId)) throw new ApiError(409, 'gift_copy_unavailable');
    const given = input.give.map((c) => rows.find((r) => r.id === c)!.rarity);
    if (tradeNeedsConfirm(cfg, given)) {
      const scope = `gift:${fromId}:${target.id}:${[...input.give].sort((a, b) => a - b).join(',')}`;
      const ask = () =>
        new ApiError(428, 'gift_confirm_required', {
          confirm: issueConfirm(confirm.session, scope, now),
          partner: target.username,
        });
      if (!confirm.token) throw ask();
      const check = checkConfirm(confirm.session, scope, confirm.token, now);
      if (check === 'invalid') throw ask();
      if (check === 'too_soon') throw new ApiError(409, 'gift_confirm_too_soon');
      if (confirm.username?.trim().toLowerCase() !== target.username.toLowerCase()) {
        throw new ApiError(409, 'gift_confirm_username');
      }
    }
    const [g] = await tx
      .insert(gifts)
      .values({ fromUser: fromId, toUser: target.id, createdAt: now })
      .returning({ id: gifts.id });
    // Quantité suivie à chaque exemplaire : deux fois la même ligne en retire deux.
    const left = new Map(rows.map((r) => [r.id, r.quantity]));
    for (const [idx, copyId] of input.give.entries()) {
      const r = rows.find((x) => x.id === copyId)!;
      const editionGameId = await takeCopy(tx, { id: r.id, quantity: left.get(r.id)! });
      left.set(r.id, left.get(r.id)! - 1);
      await giveCopy(
        tx,
        target.id,
        { cardId: r.card_id, finish: r.finish, combat: r.combat, editionGameId },
        now,
      );
      await tx.insert(giftItems).values({
        giftId: g!.id,
        idx,
        cardId: r.card_id,
        finish: r.finish,
        combat: r.combat,
      });
    }
    const [me] = await tx
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, fromId));
    await notify(tx, target.id, 'gift_received', { from: me!.username, giftId: g!.id }, now);
    // Message privé Discord au receveur (s'il a lié son compte), envoyé par le bot.
    await enqueueBotEvent(
      tx,
      'gift_received',
      { userId: target.id, from: me!.username, team: false, cards: input.give.length },
      now,
      `gift_received:${g!.id}`,
    );
    return g!.id;
  });
  return { id: giftId };
}

/** Dons envoyés et reçus (les 20 derniers), avec les dons du jour. */
export async function listGifts(db: Db, settings: Settings, userId: number, now: Date) {
  const cfg = await config(settings);
  const { rows } = await db.execute<{
    id: number;
    from_user: number | null;
    from_name: string | null;
    to_name: string;
    created_at: Date;
    reason: string | null;
    bound: boolean;
  }>(sql`
    select g.id, g.from_user, f.username as from_name, u.username as to_name, g.created_at,
      g.reason, g.bound
    from gifts g left join users f on f.id = g.from_user join users u on u.id = g.to_user
    where g.from_user = ${userId} or g.to_user = ${userId}
    order by g.created_at desc, g.id desc limit 20
  `);
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? await db
        .select()
        .from(giftItems)
        .where(sql`${giftItems.giftId} = any(${sql.param(ids)}::int[])`)
        .orderBy(giftItems.idx)
    : [];
  const cardIds = [...new Set(items.map((i) => i.cardId))];
  const views = await loadCardViews(db, cardIds);
  const owned = await ownedCounts(db, userId, cardIds);
  return {
    dailyLimit: cfg.dailyLimit,
    maxCards: cfg.maxCardsPerSide,
    today: await giftsToday(db, userId, now),
    gifts: rows.map((r) => ({
      id: r.id,
      // Don de l'équipe (12/12) : pas de joueur donneur, motif affiché.
      from: r.from_name,
      team: r.from_user === null,
      reason: r.from_user === null ? r.reason : null,
      bound: r.bound,
      to: r.to_name,
      outgoing: r.from_user === userId,
      createdAt: r.created_at,
      cards: items
        .filter((i) => i.giftId === r.id)
        .flatMap((i) => {
          const v = views.get(i.cardId);
          return v
            ? [{ ...v, finish: i.finish, combat: i.combat, owned: owned.get(i.cardId) ?? 0 }]
            : [];
        }),
    })),
  };
}

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from './client';
import { enqueueBotEvent } from './bot-webhooks';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Transfert de cartes (« CardTransferService ») commun aux échanges, au marché, aux dons entre
 * joueurs (API) et aux dons de l'équipe (dashboard et CLI). Toujours dans la transaction de
 * l'action, sur une ligne verrouillée (`for update`) et revérifiée avant l'appel.
 */

/**
 * Retire un exemplaire d'une ligne `user_cards`. Renvoie l'édition tirée (remake…) qui part
 * avec lui : l'original d'abord, sinon l'édition que le déclencheur `trim_user_card_editions`
 * retire quand la quantité baisse (la plus nombreuse).
 */
export async function takeCopy(
  tx: Tx,
  src: { id: number; quantity: number },
): Promise<number | null> {
  const { rows: eds } = await tx.execute<{ game_id: number; quantity: number }>(sql`
    select game_id, quantity from user_card_editions where user_card_id = ${src.id}
    order by quantity desc, game_id
  `);
  const noted = eds.reduce((a, e) => a + e.quantity, 0);
  const edition = src.quantity - noted > 0 ? null : (eds[0]?.game_id ?? null);
  await tx.execute(sql`
    update user_cards set quantity = quantity - 1,
      for_trade = least(for_trade, greatest(0, quantity - 2 - locked_quantity))
    where id = ${src.id}
  `);
  return edition;
}

/**
 * Donne un exemplaire (même carte, finition, Édition Combat, édition tirée). Libre par défaut
 * (échanges, marché, dons entre joueurs) ; `bound` pour un don de l'équipe lié.
 */
export async function giveCopy(
  tx: Tx,
  toUser: number,
  copy: {
    cardId: number;
    finish: string;
    combat: boolean;
    editionGameId: number | null;
    bound?: boolean;
  },
  now: Date,
) {
  const { rows } = await tx.execute<{ id: number }>(sql`
    insert into user_cards (user_id, card_id, finish, is_bound, combat, first_obtained_at)
    values (${toUser}, ${copy.cardId}, ${copy.finish}, ${copy.bound ?? false}, ${copy.combat}, ${now})
    on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat, vip)
    do update set quantity = user_cards.quantity + 1
    returning id
  `);
  if (copy.editionGameId) {
    await tx.execute(sql`
      insert into user_card_editions (user_card_id, game_id) values (${rows[0]!.id}, ${copy.editionGameId})
      on conflict (user_card_id, game_id) do update set quantity = user_card_editions.quantity + 1
    `);
    await tx.execute(sql`
      insert into user_edition_unlocks (user_id, card_id, game_id, unlocked_at)
      values (${toUser}, ${copy.cardId}, ${copy.editionGameId}, ${now}) on conflict do nothing
    `);
  }
}

// ---------------------------------------------------------------------------------------------
// Dons de l'équipe (12/12/2026) : compensation, récompense d'événement.
// ---------------------------------------------------------------------------------------------

export const ADMIN_GIFT_FINISHES = ['normal', 'holo', 'fullart'] as const;
export type AdminGiftFinish = (typeof ADMIN_GIFT_FINISHES)[number];
/** Garde-fous : cartes différentes par don, exemplaires d'une même carte. */
export const ADMIN_GIFT_MAX_CARDS = 10;
export const ADMIN_GIFT_MAX_COUNT = 5;

export class AdminGiftError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface AdminGiftInput {
  /** Admin qui donne (journal) ; `null` = commande lancée sur le serveur. */
  adminId: number | null;
  /** `all` : tous les comptes non bannis ; sinon une liste de pseudos (un seul possible). */
  to: 'all' | string[];
  cards: { cardId: number; finish?: AdminGiftFinish; count?: number }[];
  /** Liées par défaut (décision du 12/12) ; `false` = cartes libres, échangeables. */
  bound?: boolean;
  reason: string;
  dryRun: boolean;
  now: Date;
  /** Clé d'un envoi déjà commencé (relance après une coupure) : personne ne reçoit deux fois. */
  batch?: string;
}

export interface AdminGiftReport {
  batch: string;
  bound: boolean;
  cards: { cardId: number; name: string; rarity: string; finish: string; count: number }[];
  recipients: number;
  /** Déjà servis par ce même envoi (relance). */
  alreadyServed: number;
  /** Pseudos introuvables ou bannis (liste seulement). */
  notFound: string[];
  applied: boolean;
}

/**
 * Donne une ou plusieurs cartes à un joueur, une liste ou tous les joueurs. Un don par joueur
 * (table `gifts`, `from_user` nul, motif obligatoire), chacun dans sa transaction : une coupure
 * au milieu se relance avec la même clé `batch` sans doubler personne (index unique
 * `gifts_batch_user_idx`). Notification en jeu ; message privé Discord par le bot pour un don
 * à moins de 20 joueurs (au-delà, une annonce vaut mieux que des centaines de MP).
 */
export async function adminGiftCards(db: Db, o: AdminGiftInput): Promise<AdminGiftReport> {
  const reason = o.reason.trim();
  if (reason.length < 3 || reason.length > 200) {
    throw new AdminGiftError('gift_reason', 'Motif obligatoire (3 à 200 caractères).');
  }
  if (!o.cards.length || o.cards.length > ADMIN_GIFT_MAX_CARDS) {
    throw new AdminGiftError('gift_cards', `Entre 1 et ${ADMIN_GIFT_MAX_CARDS} cartes par don.`);
  }
  const wanted = o.cards.map((c) => ({
    cardId: c.cardId,
    finish: c.finish ?? 'normal',
    count: c.count ?? 1,
  }));
  for (const c of wanted) {
    if (!Number.isInteger(c.cardId) || c.cardId <= 0)
      throw new AdminGiftError('gift_cards', `Carte invalide : ${c.cardId}.`);
    if (!(ADMIN_GIFT_FINISHES as readonly string[]).includes(c.finish))
      throw new AdminGiftError('gift_cards', `Finition inconnue : ${c.finish}.`);
    if (!Number.isInteger(c.count) || c.count < 1 || c.count > ADMIN_GIFT_MAX_COUNT)
      throw new AdminGiftError('gift_cards', `De 1 à ${ADMIN_GIFT_MAX_COUNT} exemplaires.`);
  }
  // Cartes existantes et jamais exclues (contenu interdit, §4).
  const ids = [...new Set(wanted.map((c) => c.cardId))];
  const { rows: found } = await db.execute<{
    id: number;
    name: string;
    rarity: string;
    status: string;
  }>(sql`
    select c.id, g.name, c.rarity, g.status from cards c join games g on g.id = c.game_id
    where c.id = any(${sql.param(ids)}::int[])
  `);
  for (const id of ids) {
    const f = found.find((x) => Number(x.id) === id);
    if (!f) throw new AdminGiftError('gift_card_not_found', `Carte introuvable : ${id}.`);
    if (f.status === 'excluded')
      throw new AdminGiftError('gift_card_excluded', `Carte exclue : ${f.name}.`);
  }
  const cards = wanted.map((c) => {
    const f = found.find((x) => Number(x.id) === c.cardId)!;
    return { ...c, name: f.name, rarity: f.rarity };
  });

  // Destinataires : comptes non bannis.
  const names = o.to === 'all' ? null : [...new Set(o.to.map((n) => n.trim()).filter(Boolean))];
  if (names && !names.length) throw new AdminGiftError('gift_to', 'Aucun destinataire.');
  const { rows: users } = await db.execute<{ id: number; username: string }>(
    names
      ? sql`select id, username from users where banned_at is null
            and lower(username) = any(${sql.param(names.map((n) => n.toLowerCase()))}::text[])`
      : sql`select id, username from users where banned_at is null order by id`,
  );
  const notFound = names
    ? names.filter((n) => !users.some((u) => u.username.toLowerCase() === n.toLowerCase()))
    : [];
  const bound = o.bound ?? true;
  const batch = o.batch ?? `team-${o.now.toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
  const { rows: served } = await db.execute<{ to_user: number }>(
    sql`select to_user from gifts where batch = ${batch}`,
  );
  const done = new Set(served.map((r) => Number(r.to_user)));
  const todo = users.filter((u) => !done.has(Number(u.id)));
  const report: AdminGiftReport = {
    batch,
    bound,
    cards: cards.map(({ cardId, name, rarity, finish, count }) => ({
      cardId,
      name,
      rarity,
      finish,
      count,
    })),
    recipients: todo.length,
    alreadyServed: users.length - todo.length,
    notFound,
    applied: false,
  };
  if (o.dryRun) return report;

  const dm = todo.length < 20;
  for (const u of todo) {
    await db.transaction(async (tx) => {
      const { rows: g } = await tx.execute<{ id: number }>(sql`
        insert into gifts (from_user, to_user, admin_id, reason, bound, batch, created_at)
        values (null, ${u.id}, ${o.adminId}, ${reason}, ${bound}, ${batch}, ${o.now})
        on conflict (batch, to_user) where batch is not null do nothing
        returning id
      `);
      if (!g[0]) return; // Servi entre-temps (deux envois lancés en même temps).
      let idx = 0;
      for (const c of cards) {
        for (let k = 0; k < c.count; k++) {
          await giveCopy(
            tx,
            u.id,
            { cardId: c.cardId, finish: c.finish, combat: false, editionGameId: null, bound },
            o.now,
          );
          await tx.execute(sql`
            insert into gift_items (gift_id, idx, card_id, finish, combat)
            values (${g[0].id}, ${idx++}, ${c.cardId}, ${c.finish}, false)
          `);
        }
      }
      await tx.execute(sql`
        insert into notifications (user_id, kind, payload, created_at)
        values (${u.id}, 'gift_received',
          ${JSON.stringify({ from: null, team: true, reason, giftId: g[0].id })}::jsonb, ${o.now})
      `);
      if (dm) {
        await enqueueBotEvent(
          tx,
          'gift_received',
          { userId: u.id, from: null, team: true, reason, cards: idx },
          o.now,
          `gift_received:${g[0].id}`,
        );
      }
    });
  }
  await db.execute(sql`
    insert into moderation_log (admin_id, action, target_type, target_id, details, created_at)
    values (${o.adminId}, 'gift_cards', 'batch', ${batch},
      ${JSON.stringify({
        reason,
        bound,
        to: names ?? 'all',
        recipients: todo.length,
        cards: report.cards,
      })}::jsonb, ${o.now})
  `);
  return { ...report, applied: true };
}

/** Filtres de l'historique des dons (dashboard). */
export interface GiftHistoryFilter {
  source?: 'player' | 'team';
  /** Pseudo du donneur ou du receveur. */
  player?: string;
  cardId?: number;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
}

/** Historique de tous les dons (joueurs et équipe), du plus récent au plus ancien. */
export async function giftHistory(db: Db, f: GiftHistoryFilter) {
  const where = [sql`true`];
  if (f.source === 'player') where.push(sql`g.from_user is not null`);
  if (f.source === 'team') where.push(sql`g.from_user is null`);
  if (f.player) {
    const p = f.player.trim().toLowerCase();
    where.push(sql`(lower(fu.username) = ${p} or lower(tu.username) = ${p})`);
  }
  if (f.cardId)
    where.push(
      sql`exists (select 1 from gift_items i where i.gift_id = g.id and i.card_id = ${f.cardId})`,
    );
  if (f.from) where.push(sql`g.created_at >= ${f.from}`);
  if (f.to) where.push(sql`g.created_at < ${f.to}`);
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const offset = Math.max(f.offset ?? 0, 0);
  const cond = sql.join(where, sql` and `);
  const { rows } = await db.execute<{
    id: number;
    created_at: Date;
    from_name: string | null;
    to_name: string;
    admin_name: string | null;
    reason: string | null;
    bound: boolean;
    batch: string | null;
    cards: { cardId: number; name: string; rarity: string; finish: string; combat: boolean }[];
  }>(sql`
    select g.id, g.created_at, fu.username as from_name, tu.username as to_name,
      au.username as admin_name, g.reason, g.bound, g.batch,
      coalesce((
        select json_agg(json_build_object('cardId', i.card_id, 'name', gm.name, 'rarity', c.rarity,
          'finish', i.finish, 'combat', i.combat) order by i.idx)
        from gift_items i join cards c on c.id = i.card_id join games gm on gm.id = c.game_id
        where i.gift_id = g.id
      ), '[]'::json) as cards
    from gifts g
    left join users fu on fu.id = g.from_user
    join users tu on tu.id = g.to_user
    left join users au on au.id = g.admin_id
    where ${cond}
    order by g.created_at desc, g.id desc
    limit ${limit} offset ${offset}
  `);
  const { rows: total } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from gifts g
    left join users fu on fu.id = g.from_user join users tu on tu.id = g.to_user
    where ${cond}
  `);
  return {
    total: Number(total[0]?.n ?? 0),
    gifts: rows.map((r) => ({
      id: Number(r.id),
      createdAt: r.created_at,
      source: r.from_name === null ? ('team' as const) : ('player' as const),
      from: r.from_name,
      to: r.to_name,
      admin: r.admin_name,
      reason: r.reason,
      bound: r.bound,
      batch: r.batch,
      cards: r.cards,
    })),
  };
}

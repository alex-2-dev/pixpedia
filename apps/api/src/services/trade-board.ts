import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import type { CardView } from '@pixpedia/shared';
import { applyLooks, loadCardViews } from '../cards';
import { ownedCounts } from './trades';

/**
 * Bourse d'échange (`FEATURE_TRADE_BOARD`, retours du 06/12) : met en face les cartes
 * cherchées (liste de souhaits) et les doublons marqués « à échanger ». Ne crée rien : le
 * bouton « Proposer » ouvre la proposition d'échange habituelle, déjà remplie, et toutes les
 * règles des échanges s'appliquent à l'envoi.
 *
 * Joueurs visibles : pas soi, pas bannis, aucun blocage dans un sens ou l'autre, profil ouvert
 * au joueur qui regarde (public, ou amis et ami). Comme pour proposer un échange. La liste de
 * souhaits d'un joueur n'apparaît que s'il garde au moins un doublon pour l'échange.
 */

/** Joueurs dont le profil m'est ouvert (CTE `visible`). */
const visible = (me: number) => sql`
  visible as (
    select u.id, u.username from users u
    left join user_profiles p on p.user_id = u.id
    where u.id <> ${me} and u.banned_at is null
      and not exists (
        select 1 from user_blocks b
        where (b.blocker = ${me} and b.blocked = u.id) or (b.blocker = u.id and b.blocked = ${me})
      )
      and (
        coalesce(p.privacy, 'public') = 'public'
        or (p.privacy = 'friends' and exists (
          select 1 from friendships f
          where f.user_low = least(${me}, u.id) and f.user_high = greatest(${me}, u.id)
            and f.status = 'accepted'))
      )
  )`;

/** Exemplaires qu'une ligne peut céder (jamais le dernier, ni ceux engagés ailleurs). */
const free = sql`(uc.quantity - 1 - uc.locked_quantity)`;
/** Ligne d'exemplaires échangeable : libre, classique, ni Arène, ni forgée. */
const tradeableRow = sql`not uc.is_bound and not uc.forged and uc.season_id is null
  and uc.event_id is null and uc.finish <> 'arena'`;

type OfferRow = {
  user_id: number;
  username: string;
  copy_id: number;
  card_id: number;
  finish: string;
  combat: boolean;
  available: number;
  marked: boolean;
};

export type BoardCard = CardView & {
  copyId: number;
  finish: string;
  combat: boolean;
  available: number;
  marked: boolean;
  owned: number;
};

export interface BoardMatch {
  username: string;
  /** Ses doublons marqués « à échanger » qui sont dans ma liste de souhaits. */
  theyHave: BoardCard[];
  /** Mes doublons échangeables qui sont dans sa liste de souhaits. */
  theyWant: BoardCard[];
  mutual: boolean;
}

export interface BoardOffer {
  card: BoardCard;
  /** Joueurs qui la proposent (les 3 premiers), avec l'exemplaire à demander. */
  players: { username: string; copyId: number }[];
  count: number;
}

export interface BoardWant {
  card: CardView & { owned: number };
  /** Joueurs qui la cherchent (les 3 premiers). */
  players: string[];
  count: number;
  /** Mon doublon échangeable de cette carte, s'il y en a un. */
  mine: { copyId: number; available: number } | null;
}

const LIMIT = { matches: 30, offers: 60, wants: 60, players: 3 };

export async function tradeBoard(db: Db, me: number) {
  // Mes souhaits.
  const { rows: wishRows } = await db.execute<{ card_id: number }>(sql`
    select card_id from wishlist where user_id = ${me} order by created_at
  `);
  const wished = wishRows.map((r) => Number(r.card_id));

  // Leurs doublons marqués « à échanger » (encore cessibles).
  const { rows: offerRows } = await db.execute<OfferRow>(sql`
    with ${visible(me)}
    select uc.user_id, v.username, uc.id as copy_id, uc.card_id, uc.finish, uc.combat,
           least(uc.for_trade, ${free})::int as available, true as marked
    from user_cards uc join visible v on v.id = uc.user_id join cards c on c.id = uc.card_id
    where uc.for_trade > 0 and least(uc.for_trade, ${free}) > 0 and ${tradeableRow}
    order by array_position(array['hof','final','boss','combo','bonus','starter'], c.rarity),
             uc.card_id, uc.id
  `);
  const offers = offerRows.map((r) => ({ ...r, copy_id: Number(r.copy_id) }));

  // Mes doublons échangeables (marqués d'abord).
  const { rows: mineRows } = await db.execute<OfferRow>(sql`
    select uc.user_id, '' as username, uc.id as copy_id, uc.card_id, uc.finish, uc.combat,
           ${free}::int as available, uc.for_trade > 0 as marked
    from user_cards uc
    where uc.user_id = ${me} and ${free} > 0 and ${tradeableRow}
    order by (uc.for_trade > 0) desc, uc.id
  `);
  const mine = mineRows.map((r) => ({ ...r, copy_id: Number(r.copy_id) }));

  // Leurs souhaits.
  const { rows: wantRows } = await db.execute<{
    user_id: number;
    username: string;
    card_id: number;
  }>(
    sql`
    with ${visible(me)}
    select w.user_id, v.username, w.card_id from wishlist w join visible v on v.id = w.user_id
    -- Liste de souhaits privée jusqu'ici : montrée seulement si le joueur échange déjà
    -- (au moins un doublon gardé pour l'échange). Garder un doublon vaut accord.
    where exists (select 1 from user_cards m where m.user_id = w.user_id and m.for_trade > 0)
    order by w.created_at desc
  `,
  );
  const wants = wantRows.map((r) => ({ ...r, card_id: Number(r.card_id) }));

  const cardIds = [...new Set([...offers, ...mine, ...wants].map((r) => Number(r.card_id)))];
  const views = await applyLooks(db, me, await loadCardViews(db, cardIds));
  const owned = await ownedCounts(db, me, cardIds);
  const card = (r: OfferRow): BoardCard | null => {
    const v = views.get(Number(r.card_id));
    return v
      ? {
          ...v,
          copyId: r.copy_id,
          finish: r.finish,
          combat: r.combat,
          available: r.available,
          marked: r.marked,
          owned: owned.get(Number(r.card_id)) ?? 0,
        }
      : null;
  };
  const cards = (list: OfferRow[]) => list.flatMap((r) => card(r) ?? []);

  // Correspondances par joueur.
  const wishedSet = new Set(wished);
  const byUser = new Map<number, { username: string; have: OfferRow[]; want: Set<number> }>();
  const entry = (id: number, username: string) => {
    let e = byUser.get(id);
    if (!e) byUser.set(id, (e = { username, have: [], want: new Set() }));
    return e;
  };
  for (const o of offers)
    if (wishedSet.has(Number(o.card_id))) entry(o.user_id, o.username).have.push(o);
  const mineCards = new Set(mine.map((m) => Number(m.card_id)));
  for (const w of wants)
    if (mineCards.has(w.card_id)) entry(w.user_id, w.username).want.add(w.card_id);
  const matches: BoardMatch[] = [...byUser.values()]
    .map((e) => ({
      username: e.username,
      theyHave: cards(e.have),
      // Un exemplaire par carte cherchée (le marqué d'abord).
      theyWant: cards([...e.want].map((id) => mine.find((m) => Number(m.card_id) === id)!)),
      mutual: e.have.length > 0 && e.want.size > 0,
    }))
    .sort(
      (a, b) =>
        Number(b.mutual) - Number(a.mutual) ||
        b.theyHave.length + b.theyWant.length - (a.theyHave.length + a.theyWant.length) ||
        a.username.localeCompare(b.username),
    )
    .slice(0, LIMIT.matches);

  // Cartes proposées, regroupées par carte et finition.
  const offerGroups = new Map<string, { first: OfferRow; players: OfferRow[] }>();
  for (const o of offers) {
    const key = `${o.card_id}:${o.finish}:${o.combat}`;
    const g = offerGroups.get(key);
    if (g) g.players.push(o);
    else offerGroups.set(key, { first: o, players: [o] });
  }
  const offerList: BoardOffer[] = [...offerGroups.values()].slice(0, LIMIT.offers).flatMap((g) => {
    const c = card(g.first);
    return c
      ? [
          {
            card: c,
            players: g.players
              .slice(0, LIMIT.players)
              .map((p) => ({ username: p.username, copyId: p.copy_id })),
            count: g.players.length,
          },
        ]
      : [];
  });

  // Cartes cherchées : celles que j'ai en double d'abord, puis les plus demandées.
  const wantGroups = new Map<number, string[]>();
  for (const w of wants)
    wantGroups.set(w.card_id, [...(wantGroups.get(w.card_id) ?? []), w.username]);
  const wantList: BoardWant[] = [...wantGroups]
    .sort(
      (a, b) =>
        Number(mineCards.has(b[0])) - Number(mineCards.has(a[0])) ||
        b[1].length - a[1].length ||
        a[0] - b[0],
    )
    .slice(0, LIMIT.wants)
    .flatMap(([id, players]) => {
      const v = views.get(id);
      if (!v) return [];
      const m = mine.find((x) => Number(x.card_id) === id);
      return [
        {
          card: { ...v, owned: owned.get(id) ?? 0 },
          players: players.slice(0, LIMIT.players),
          count: players.length,
          mine: m ? { copyId: m.copy_id, available: m.available } : null,
        },
      ];
    });

  return {
    wished: wished.length,
    marked: mine.filter((m) => m.marked).length,
    matches,
    offers: offerList,
    wants: wantList,
  };
}

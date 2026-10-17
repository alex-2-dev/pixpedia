import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Transfert d'exemplaires entre joueurs (échanges, marché). Toujours dans la transaction de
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

/** Donne un exemplaire libre (même carte, finition, Édition Combat, édition tirée). */
export async function giveCopy(
  tx: Tx,
  toUser: number,
  copy: { cardId: number; finish: string; combat: boolean; editionGameId: number | null },
  now: Date,
) {
  const { rows } = await tx.execute<{ id: number }>(sql`
    insert into user_cards (user_id, card_id, finish, is_bound, combat, first_obtained_at)
    values (${toUser}, ${copy.cardId}, ${copy.finish}, false, ${copy.combat}, ${now})
    on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat)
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

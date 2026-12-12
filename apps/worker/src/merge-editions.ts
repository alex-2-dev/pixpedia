import { sql } from 'drizzle-orm';
import { moderationLog, type Db } from '@pixpedia/db';

/**
 * Fusion des exemplaires possédés d'une édition (remake, remaster, portage, Deluxe…) qui avait sa
 * propre carte avant le lot 1 (spec §3.3 bis) : ils rejoignent la carte d'origine, chaque
 * exemplaire garde son édition (`user_card_editions`). Rien n'est perdu : un exemplaire en
 * trop devient un doublon. À sec, rien n'est modifié.
 */

interface Row extends Record<string, unknown> {
  copy_id: number;
  user_id: number;
  username: string;
  edition_game_id: number;
  edition_name: string;
  root_card_id: number;
  root_name: string;
  finish: string;
  is_bound: boolean;
  event_id: number | null;
  quantity: number;
  for_trade: number;
  locked_quantity: number;
  is_favorite: boolean;
  first_obtained_at: Date;
  target_exists: boolean;
}

export interface MergeReport {
  rows: number;
  copies: number;
  players: number;
  /** Lignes dont le joueur avait déjà la carte d'origine : ses exemplaires deviennent des doublons. */
  becomeDuplicates: number;
  perPlayer: { username: string; rows: number; copies: number }[];
  examples: { username: string; edition: string; original: string; quantity: number }[];
}

export async function mergeOwnedEditions(
  db: Db,
  opts: { dryRun: boolean; log: (m: string) => void },
): Promise<MergeReport> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<Row>(sql`
      select uc.id as copy_id, uc.user_id, u.username, g.id as edition_game_id, g.name as edition_name,
             rc.id as root_card_id, rg.name as root_name, uc.finish, uc.is_bound, uc.event_id,
             uc.quantity, uc.for_trade, uc.locked_quantity, uc.is_favorite, uc.first_obtained_at,
             exists (select 1 from user_cards t where t.user_id = uc.user_id and t.card_id = rc.id
                     and t.finish = uc.finish and t.is_bound = uc.is_bound
                     and coalesce(t.event_id, 0) = coalesce(uc.event_id, 0)) as target_exists
      from user_cards uc
      join users u on u.id = uc.user_id
      join cards c on c.id = uc.card_id
      join games g on g.id = c.game_id
      join games rg on rg.id = g.edition_parent_id
      join cards rc on rc.game_id = rg.id and rc.series_id = c.series_id
      where g.edition_parent_id is not null
      order by u.username, rg.name
      for update of uc
    `);

    const perPlayer = new Map<string, { rows: number; copies: number }>();
    for (const r of rows) {
      const p = perPlayer.get(r.username) ?? { rows: 0, copies: 0 };
      p.rows++;
      p.copies += r.quantity;
      perPlayer.set(r.username, p);
    }
    const report: MergeReport = {
      rows: rows.length,
      copies: rows.reduce((a, r) => a + r.quantity, 0),
      players: perPlayer.size,
      becomeDuplicates: rows.filter((r) => r.target_exists).length,
      perPlayer: [...perPlayer].map(([username, p]) => ({ username, ...p })),
      examples: rows.slice(0, 15).map((r) => ({
        username: r.username,
        edition: r.edition_name,
        original: r.root_name,
        quantity: r.quantity,
      })),
    };
    if (opts.dryRun) {
      opts.log('À sec : aucune modification.');
      return report;
    }

    for (const r of rows) {
      // La carte d'origine reçoit les exemplaires (et leurs marquages) ; même ligne si le joueur
      // l'avait déjà, dans la même finition et la même liaison.
      const { rows: target } = await tx.execute<{ id: number }>(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, event_id, quantity, for_trade,
                                locked_quantity, is_favorite, first_obtained_at)
        values (${r.user_id}, ${r.root_card_id}, ${r.finish}, ${r.is_bound}, ${r.event_id}, ${r.quantity},
                ${r.for_trade}, ${r.locked_quantity}, ${r.is_favorite}, ${r.first_obtained_at})
        on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat, vip) do update set
          quantity = user_cards.quantity + excluded.quantity,
          for_trade = user_cards.for_trade + excluded.for_trade,
          locked_quantity = user_cards.locked_quantity + excluded.locked_quantity,
          is_favorite = user_cards.is_favorite or excluded.is_favorite,
          first_obtained_at = least(user_cards.first_obtained_at, excluded.first_obtained_at)
        returning id
      `);
      await tx.execute(sql`
        insert into user_card_editions (user_card_id, game_id, quantity)
        values (${target[0]!.id}, ${r.edition_game_id}, ${r.quantity})
        on conflict (user_card_id, game_id) do update set quantity = user_card_editions.quantity + excluded.quantity
      `);
      // L'édition est débloquée pour « Afficher comme ».
      await tx.execute(sql`
        insert into user_edition_unlocks (user_id, card_id, game_id)
        values (${r.user_id}, ${r.root_card_id}, ${r.edition_game_id})
        on conflict do nothing
      `);
      await tx.execute(sql`delete from user_cards where id = ${r.copy_id}`);
    }
    await tx.insert(moderationLog).values({
      adminId: null,
      action: 'merge_editions',
      details: { rows: report.rows, copies: report.copies, players: report.players },
    });
    opts.log(`${report.rows} lignes fusionnées (${report.copies} exemplaires).`);
    return report;
  });
}

export function formatMergeReport(r: MergeReport): string {
  const lines = [
    `Lignes à fusionner      ${r.rows}`,
    `Exemplaires             ${r.copies}`,
    `Joueurs concernés       ${r.players}`,
    `Deviennent des doublons ${r.becomeDuplicates} lignes (le joueur avait déjà l'original)`,
    'Par joueur :',
    ...r.perPlayer.map(
      (p) => `  ${p.username.padEnd(20)} ${p.rows} lignes, ${p.copies} exemplaires`,
    ),
    'Exemples :',
    ...r.examples.map((e) => `  ${e.username} : ${e.edition} → ${e.original} (×${e.quantity})`),
  ];
  return lines.join('\n');
}

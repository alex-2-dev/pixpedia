import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import {
  copyEdition,
  displayedEdition,
  groupEditions,
  type CopyEdition,
  type Rarity,
  type SeasonSeal,
} from '@pixpedia/shared';
import { loadSeasonVersions } from '../cards';

/** Une édition possédée et ce qu'il faut pour l'afficher (vignette compacte ou complète). */
export interface OwnedEditionView {
  edition: CopyEdition;
  copyId: number;
  quantity: number;
  finish: string;
  isBound: boolean;
  eventName: string | null;
  rarity: Rarity;
  season: SeasonSeal | null;
}

export interface OwnedEditions {
  gameId: number;
  editions: OwnedEditionView[];
  /** Exemplaire affiché en mode compact (choix du joueur, sinon la meilleure édition). */
  displayedCopyId: number;
  preferred: boolean;
}

/**
 * Éditions possédées par un joueur pour ces cartes (détail d'un set) : mêmes règles que le
 * classeur (shared `editions-view`), rareté de saison pour un exemplaire de saison.
 */
export async function loadOwnedEditions(
  db: Db,
  userId: number,
  cardIds: number[],
): Promise<Map<number, OwnedEditions>> {
  const out = new Map<number, OwnedEditions>();
  if (!cardIds.length) return out;
  const { rows } = await db.execute<{
    copy_id: number;
    card_id: number;
    game_id: number;
    rarity: Rarity;
    finish: string;
    is_bound: boolean;
    event_name: string | null;
    quantity: number;
    season_id: number | null;
  }>(sql`
    select uc.id as copy_id, uc.card_id, c.game_id, c.rarity, uc.finish, uc.is_bound,
           e.name as event_name, uc.quantity, uc.season_id
    from user_cards uc join cards c on c.id = uc.card_id
    left join events e on e.id = uc.event_id
    where uc.user_id = ${userId} and uc.season_id is null
      and uc.card_id = any(${sql.param(cardIds)}::int[])
    order by uc.first_obtained_at, uc.id
  `);
  if (!rows.length) return out;
  const { rows: prefs } = await db.execute<{ game_id: number; preferred_copy_id: number }>(sql`
    select game_id, preferred_copy_id from user_card_display where user_id = ${userId}
  `);
  const preferred = new Map(prefs.map((p) => [p.game_id, Number(p.preferred_copy_id)]));
  const seasons = await loadSeasonVersions(db, [...new Set(rows.map((r) => r.card_id))]);
  const byCard = new Map<number, typeof rows>();
  for (const r of rows) byCard.set(r.card_id, [...(byCard.get(r.card_id) ?? []), r]);
  for (const [cardId, list] of byCard) {
    const groups = groupEditions(
      list.map((r) => ({
        copyId: Number(r.copy_id),
        edition: copyEdition({ finish: r.finish, seasonId: r.season_id }),
        quantity: r.quantity,
      })),
    );
    const gameId = list[0]!.game_id;
    const shown = displayedEdition(groups, preferred.get(gameId));
    out.set(cardId, {
      gameId,
      preferred: preferred.has(gameId),
      displayedCopyId: shown.copyId,
      editions: groups.map((g) => {
        const c = list.find((r) => Number(r.copy_id) === g.copyId)!;
        const sv = c.season_id
          ? seasons.get(cardId)?.find((x) => x.seasonId === c.season_id)
          : undefined;
        return {
          edition: g.edition,
          copyId: g.copyId,
          quantity: g.quantity,
          finish: c.finish,
          isBound: c.is_bound,
          eventName: c.event_name,
          rarity: sv ? sv.rarity : c.rarity,
          season: sv
            ? { code: sv.code, number: sv.number, cards: sv.cards, theme: sv.theme }
            : null,
        };
      }),
    });
  }
  return out;
}

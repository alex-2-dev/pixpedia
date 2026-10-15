import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import {
  FAMILY_LABELS,
  RARITIES,
  addonKind,
  cardNumber,
  igdbCoverUrl,
  type CardView,
  type EditionView,
  type Family,
  type Rarity,
} from '@pixpedia/shared';

interface CardViewRow extends Record<string, unknown> {
  card_id: number;
  number: number;
  game_id: number;
  series_code: string;
  name: string;
  first_release_date: string | null;
  cover_image_id: string | null;
  platform: string | null;
  rarity: Rarity;
  family: Family;
  atk: number;
  def: number;
  hp: number;
  spd: number;
  game_type: number | null;
  parent_name: string | null;
  parent_card_id: number | null;
}

export function toCardView(r: CardViewRow): CardView {
  return {
    cardId: r.card_id,
    gameId: r.game_id,
    number: cardNumber(r.number),
    seriesCode: r.series_code,
    name: r.name,
    year: r.first_release_date ? Number(String(r.first_release_date).slice(0, 4)) : null,
    platform: r.platform,
    rarity: r.rarity,
    rarityLabel: RARITIES[r.rarity].label,
    cost: RARITIES[r.rarity].cost,
    family: r.family,
    familyLabel: FAMILY_LABELS[r.family],
    atk: r.atk,
    def: r.def,
    hp: r.hp,
    spd: r.spd,
    coverUrl: r.cover_image_id ? igdbCoverUrl(r.cover_image_id) : null,
    addon: addonKind(r.game_type),
    parentGame: r.parent_name ? { name: r.parent_name, cardId: r.parent_card_id } : null,
  };
}

/**
 * Carte de l'Édition Saison : rareté du set de saison (`season_cards.rarity`), qui peut
 * différer de celle de la série, avec son libellé et son coût.
 */
export function withSeasonRarity(view: CardView, rarity: Rarity): CardView {
  return { ...view, rarity, rarityLabel: RARITIES[rarity].label, cost: RARITIES[rarity].cost };
}

/**
 * Vues complètes des cartes demandées, une seule requête.
 * Plateforme principale : la plateforme officielle d'id IGDB le plus petit (souvent la plateforme d'origine).
 */
export async function loadCardViews(db: Db, cardIds: number[]): Promise<Map<number, CardView>> {
  if (!cardIds.length) return new Map();
  const { rows } = await db.execute<CardViewRow>(sql`
    select c.id as card_id, c.number, g.id as game_id, s.code as series_code, g.name, g.first_release_date::text,
           -- Jaquette de la version la plus récente (remake, remaster) si la carte en a une.
           case when gm.cover_hidden then null
                when dg.id is not null and not coalesce(dgm.cover_hidden, false) then dg.cover_image_id
                else g.cover_image_id end as cover_image_id,
           g.game_type, pg.name as parent_name, pc.id as parent_card_id, c.rarity, c.family, c.atk, c.def, c.hp, c.spd,
           (select coalesce(p.abbreviation, p.name) from game_platforms gp
              join platforms p on p.id = gp.platform_id
             where gp.game_id = g.id and p.is_official
             order by p.id limit 1) as platform
    from cards c
    join games g on g.id = c.game_id
    join series s on s.id = c.series_id
    left join game_moderation gm on gm.game_id = g.id
    left join games dg on dg.id = g.display_cover_game_id
    left join game_moderation dgm on dgm.game_id = dg.id
    left join games pg on pg.id = g.parent_game_id
    left join cards pc on pc.game_id = pg.id and pc.series_id = c.series_id
    where c.id = any(${sql.param(cardIds)}::int[])
  `);
  return new Map(rows.map((r) => [r.card_id, toCardView(r)]));
}

export interface EditionLook {
  coverUrl: string | null;
  year: number | null;
  platform: string | null;
  edition: EditionView;
}

/**
 * Apparence des éditions (remake, remaster, portage) d'exemplaires : jaquette, année et
 * plateforme de la version, plus le bandeau (spec §3.3 bis, maquette section 3 bis).
 */
export async function loadEditionLooks(
  db: Db,
  gameIds: number[],
): Promise<Map<number, EditionLook>> {
  if (!gameIds.length) return new Map();
  const { rows } = await db.execute<{
    id: number;
    name: string;
    kind: string | null;
    year: number | null;
    original_year: number | null;
    cover_image_id: string | null;
    platforms: string | null;
  }>(sql`
    select e.id, e.name, e.edition_kind as kind,
           extract(year from e.first_release_date)::int as year,
           extract(year from o.first_release_date)::int as original_year,
           case when gm.cover_hidden then null else e.cover_image_id end as cover_image_id,
           (select string_agg(x.label, ' · ') from (
              select coalesce(p.abbreviation, p.name) as label from game_platforms gp
              join platforms p on p.id = gp.platform_id
              where gp.game_id = e.id and p.is_official order by p.id desc limit 2) x) as platforms
    from games e
    left join games o on o.id = e.edition_parent_id
    left join game_moderation gm on gm.game_id = e.id
    where e.id = any(${sql.param(gameIds)}::int[])
  `);
  return new Map(
    rows.map((r) => [
      r.id,
      {
        coverUrl: r.cover_image_id ? igdbCoverUrl(r.cover_image_id) : null,
        year: r.year,
        platform: r.platforms?.split(' · ')[0] ?? null,
        edition: {
          gameId: r.id,
          kind: r.kind === 'remaster' || r.kind === 'port' ? r.kind : 'remake',
          name: r.name,
          year: r.year,
          platforms: r.platforms,
          originalYear: r.original_year,
        },
      },
    ]),
  );
}

/** Vue d'un exemplaire : celle de la carte, habillée de son édition s'il en a une. */
export function withEdition(view: CardView, look: EditionLook | undefined): CardView {
  if (!look) return { ...view, edition: null };
  return {
    ...view,
    coverUrl: look.coverUrl ?? view.coverUrl,
    year: look.year ?? view.year,
    platform: look.platform ?? view.platform,
    edition: look.edition,
  };
}

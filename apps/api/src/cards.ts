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
           -- Jaquette du jeu d'origine ; une autre édition se choisit avec « Afficher comme ».
           case when gm.cover_hidden then null else g.cover_image_id end as cover_image_id,
           g.game_type, pg.name as parent_name, pc.id as parent_card_id, c.rarity, c.family, c.atk, c.def, c.hp, c.spd,
           (select coalesce(p.abbreviation, p.name) from game_platforms gp
              join platforms p on p.id = gp.platform_id
             where gp.game_id = g.id and p.is_official
             order by p.id limit 1) as platform
    from cards c
    join games g on g.id = c.game_id
    join series s on s.id = c.series_id
    left join game_moderation gm on gm.game_id = g.id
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
          kind:
            r.kind === 'remaster' || r.kind === 'port' || r.kind === 'version' ? r.kind : 'remake',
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

/**
 * Édition choisie par le joueur (« Afficher comme ») : nom, jaquette, année et plateforme de
 * l'édition sur ses cartes. Apparence seulement. Sans joueur ou sans choix, rien ne change.
 */
export async function applyLooks(
  db: Db,
  userId: number | null | undefined,
  views: Map<number, CardView>,
): Promise<Map<number, CardView>> {
  if (!userId || !views.size) return views;
  const { rows } = await db.execute<{ card_id: number; game_id: number }>(sql`
    select card_id, game_id from user_card_looks
    where user_id = ${userId} and card_id = any(${sql.param([...views.keys()])}::int[])
  `);
  if (!rows.length) return views;
  const looks = await loadEditionLooks(
    db,
    rows.map((r) => r.game_id),
  );
  for (const r of rows) {
    const view = views.get(r.card_id);
    const look = looks.get(r.game_id);
    if (!view || !look) continue;
    // « Original » : la vraie jaquette du jeu, pas celle de sa dernière version (affichée par
    // défaut sur une carte fusionnée). Nom et année restent ceux de la carte.
    views.set(
      r.card_id,
      r.game_id === view.gameId
        ? {
            ...view,
            coverUrl: look.coverUrl ?? view.coverUrl,
            edition: null,
            lookGameId: r.game_id,
          }
        : withLook(view, look),
    );
  }
  return views;
}

/** Vue habillée d'une édition choisie : son nom en plus de sa jaquette (bandeau sauf Deluxe…). */
export function withLook(view: CardView, look: EditionLook): CardView {
  const dressed = withEdition(view, look);
  return {
    ...dressed,
    name: look.edition.name,
    // Une édition commerciale (Deluxe, Gold) porte déjà son nom : pas de bandeau en plus.
    edition: look.edition.kind === 'version' ? null : look.edition,
    lookGameId: look.edition.gameId,
  };
}

export interface LookChoice {
  gameId: number;
  name: string;
  kind: 'original' | EditionView['kind'];
  year: number | null;
  coverUrl: string | null;
}

/**
 * Choix de « Afficher comme » pour un joueur : la carte d'origine, puis les éditions qu'il a
 * déjà tirées (débloquées, ou gardées sur un exemplaire), toujours rattachées à cette carte.
 */
export async function lookOptions(
  db: Db,
  userId: number,
  cardId: number,
  base: CardView,
): Promise<{ current: number | null; choices: LookChoice[] }> {
  const { rows } = await db.execute<{ game_id: number }>(sql`
    select distinct x.game_id from (
      select game_id from user_edition_unlocks where user_id = ${userId} and card_id = ${cardId}
      union
      select uce.game_id from user_card_editions uce
      join user_cards uc on uc.id = uce.user_card_id
      where uc.user_id = ${userId} and uc.card_id = ${cardId}
    ) x
    join games e on e.id = x.game_id and e.edition_parent_id = ${base.gameId}
  `);
  const looks = await loadEditionLooks(db, [...rows.map((r) => r.game_id), base.gameId]);
  const original = looks.get(base.gameId);
  looks.delete(base.gameId);
  const { rows: current } = await db.execute<{ game_id: number }>(sql`
    select game_id from user_card_looks where user_id = ${userId} and card_id = ${cardId}
  `);
  const editions = [...looks.values()]
    .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.edition.gameId - b.edition.gameId)
    .map((l) => ({
      gameId: l.edition.gameId,
      name: l.edition.name,
      kind: l.edition.kind,
      year: l.year,
      coverUrl: l.coverUrl,
    }));
  return {
    current: current[0]?.game_id ?? null,
    choices: [
      {
        gameId: base.gameId,
        name: base.name,
        kind: 'original',
        year: base.year,
        // Sa propre jaquette (la carte affiche par défaut celle de la dernière version).
        coverUrl: original?.coverUrl ?? base.coverUrl,
      },
      ...editions,
    ],
  };
}

/** Version Saison d'une carte : la saison et la rareté de la carte dans son set (figée). */
export interface SeasonVersion {
  seasonId: number;
  code: string;
  number: number;
  name: string;
  rarity: Rarity;
  /** Taille du set (dos BIOS). */
  cards: number;
  /** Thème de la saison : visuels de l'Édition Saison et de son dos. */
  theme: string;
  /** Saison en cours (programmée, active ou en transition). */
  current: boolean;
}

/** Versions Saison des cartes demandées (saisons créées, brouillons exclus), par numéro. */
export async function loadSeasonVersions(
  db: Db,
  cardIds: number[],
): Promise<Map<number, SeasonVersion[]>> {
  const out = new Map<number, SeasonVersion[]>();
  if (!cardIds.length) return out;
  const { rows } = await db.execute<{
    card_id: number;
    season_id: number;
    code: string;
    number: number;
    name: string;
    theme: string;
    rarity: Rarity;
    cards: number;
    current: boolean;
  }>(sql`
    select sc.card_id, s.id as season_id, s.code, s.number, s.name, s.theme_slug as theme, sc.rarity,
           s.status in ('scheduled', 'active', 'transition') as current,
           (select count(*)::int from season_cards x where x.season_id = s.id) as cards
    from season_cards sc join seasons s on s.id = sc.season_id
    where sc.card_id = any(${sql.param(cardIds)}::int[]) and s.status <> 'draft'
    order by s.number
  `);
  for (const r of rows) {
    const list = out.get(r.card_id) ?? [];
    list.push({
      seasonId: r.season_id,
      code: r.code,
      number: r.number,
      name: r.name,
      rarity: r.rarity,
      cards: r.cards,
      theme: r.theme,
      current: r.current,
    });
    out.set(r.card_id, list);
  }
  return out;
}

/** Vue de la version Saison : rareté du set de la saison et sceau de la saison. */
export function withSeasonVersion(view: CardView, v: SeasonVersion): CardView {
  return {
    ...withSeasonRarity(view, v.rarity),
    season: { code: v.code, number: v.number, cards: v.cards, theme: v.theme },
  };
}

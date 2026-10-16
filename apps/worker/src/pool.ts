import { eq, sql } from 'drizzle-orm';
import { drawPool, drawPoolCounts, packTypes, type Db } from '@pixpedia/db';
import {
  CLASSIC_PACK_ODDS,
  PACK_SIZE,
  RARITY_KEYS,
  SHOP_MIN_CARDS,
  setPackCode,
  thematicPackCost,
  type Rarity,
  type SetType,
} from '@pixpedia/shared';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface PoolSummary {
  packType: string;
  counts: Record<Rarity, number>;
}

/** Filtre d'un pack thématique : le pool est un set de la série. */
export interface PackFilter {
  set?: { type: SetType; key: string };
  /** Pack de saison : tiré dans `season_cards`, taux de la saison (`economy_config`). */
  season?: true;
  /** Pack collection : tiré dans le pool du pack standard, hors du set de saison. */
  collection?: true;
}

/**
 * Crée le pack standard et le pack de saison s'ils n'existent pas. Le pack de saison n'est
 * jamais en boutique (inactif ici) : il s'ouvre par `/packs/open`, sur le stock de la saison.
 */
export async function ensurePackTypes(db: Db | Tx): Promise<void> {
  await db
    .insert(packTypes)
    .values([
      { code: 'standard', name: 'Pack standard', odds: CLASSIC_PACK_ODDS },
      {
        code: 'collection',
        name: 'Pack collection',
        filter: { collection: true },
        odds: CLASSIC_PACK_ODDS,
        finishOdds: { holo: 0, fullart: 0 },
        bindsCards: true,
        isActive: false,
      },
      {
        code: 'season',
        name: 'Pack de saison',
        filter: { season: true },
        odds: CLASSIC_PACK_ODDS,
        finishOdds: { holo: 0, fullart: 0 },
        bindsCards: true,
        isActive: false,
      },
    ])
    .onConflictDoNothing({ target: packTypes.code });
}

/**
 * Boutique (spec §5.5) : un pack par set assez grand de la série (seuils `SHOP_MIN_CARDS`, en
 * cartes tirables), prix selon la taille (`thematicPackCost`). Code stable « type-clé » : un
 * pack garde son id (et son historique) d'une série à l'autre. Les packs dont le set est
 * devenu trop petit ou a disparu sont désactivés, jamais supprimés.
 */
export async function rebuildShopPacks(
  tx: Tx,
  seriesId: number,
  minCards: Record<SetType, number> = SHOP_MIN_CARDS,
): Promise<number> {
  const { rows } = await tx.execute<{ type: SetType; key: string; name: string; n: number }>(sql`
    select s.type, s.key, s.name, coalesce(sum(d.n), 0)::int as n
    from sets s left join set_draw_counts d on d.set_id = s.id
    where s.series_id = ${seriesId}
    group by s.id
  `);
  const chosen = rows.filter((r) => r.n >= Math.max(PACK_SIZE, minCards[r.type] ?? Infinity));
  // Mêmes taux que le pack standard (modifiables dans le back-office pendant la bêta).
  const [standard] = await tx
    .select({ odds: packTypes.odds })
    .from(packTypes)
    .where(eq(packTypes.code, 'standard'));
  const odds = standard?.odds ?? CLASSIC_PACK_ODDS;
  await tx.execute(sql`update pack_types set is_active = false where filter ? 'set'`);
  for (let i = 0; i < chosen.length; i += 500) {
    await tx
      .insert(packTypes)
      .values(
        chosen.slice(i, i + 500).map((r) => ({
          code: setPackCode(r.type, r.key),
          name: `Pack ${r.name}`,
          filter: { set: { type: r.type, key: r.key } },
          cost: thematicPackCost(r.n),
          odds,
          category: r.type,
          size: r.n,
          isActive: true,
        })),
      )
      // Le nom d'un pack déjà créé est gardé (il a pu être retouché à la main).
      .onConflictDoUpdate({
        target: packTypes.code,
        set: {
          filter: sql`excluded.filter`,
          cost: sql`excluded.cost`,
          category: sql`excluded.category`,
          size: sql`excluded.size`,
          isActive: true,
        },
      });
  }
  return chosen.length;
}

/**
 * Reconstruit `draw_pool` et `draw_pool_counts` à partir des cartes de la série `seriesId`
 * dont le jeu est tirable. À appeler dans la transaction qui modifie les cartes et les sets :
 * les lecteurs voient l'ancien pool jusqu'au COMMIT, jamais un pool vide (spec §8.4).
 * Seuls les packs sans set (le pack standard) ont un pool copié ici.
 */
export async function rebuildDrawPool(tx: Tx, seriesId: number): Promise<PoolSummary[]> {
  await ensurePackTypes(tx);
  // Les packs de set tirent directement dans `set_cards` (index `draw_idx`) : pas de copie.
  const types = (await tx.select().from(packTypes)).filter((t) => {
    const f = t.filter as PackFilter;
    return !f.set && !f.season && !f.collection;
  });
  const summaries: PoolSummary[] = [];

  for (const type of types) {
    const filter = type.filter as PackFilter;
    await tx.delete(drawPool).where(eq(drawPool.packTypeId, type.id));
    await tx.delete(drawPoolCounts).where(eq(drawPoolCounts.packTypeId, type.id));

    const setJoin = filter.set
      ? sql`join set_cards sc on sc.card_id = c.id
            join sets s on s.id = sc.set_id and s.series_id = ${seriesId}
                       and s.type = ${filter.set.type} and s.key = ${filter.set.key}`
      : sql``;
    await tx.execute(sql`
      insert into draw_pool (pack_type_id, rarity, idx, card_id)
      select ${type.id}, c.rarity, row_number() over (partition by c.rarity order by c.id), c.id
      from cards c
      join games g on g.id = c.game_id
      ${setJoin}
      where c.series_id = ${seriesId} and g.status = 'eligible' and g.is_drawable
        and g.edition_parent_id is null
        -- Pack de base : seulement les jeux connus (spec §26.4, lot 1).
        and (${filter.set ? sql`true` : sql`g.is_known`})
    `);
    const { rows } = await tx.execute<{ rarity: Rarity; n: number }>(sql`
      insert into draw_pool_counts (pack_type_id, rarity, n)
      select pack_type_id, rarity, count(*) from draw_pool
      where pack_type_id = ${type.id}
      group by pack_type_id, rarity
      returning rarity, n
    `);

    const counts = Object.fromEntries(RARITY_KEYS.map((k) => [k, 0])) as Record<Rarity, number>;
    for (const r of rows) counts[r.rarity] = r.n;
    const total = rows.reduce((a, r) => a + r.n, 0);
    // Les packs thématiques suivent leur set (5 cartes différentes au moins pour remplir
    // un pack) ; le pack standard reste toujours actif.
    if (filter.set) {
      await tx
        .update(packTypes)
        .set({ isActive: total >= PACK_SIZE })
        .where(eq(packTypes.id, type.id));
    }
    if (type.isActive || total > 0) summaries.push({ packType: type.code, counts });
  }
  return summaries;
}

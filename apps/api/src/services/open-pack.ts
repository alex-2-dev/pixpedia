import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  cards,
  currencyLedger,
  drawPoolCounts,
  packOpenings,
  packTypes,
  setDrawCounts,
  sets,
  userCards,
  users,
  type Db,
} from '@pixpedia/db';
import {
  PACK_SIZE,
  applyPity,
  computePackStock,
  discountedCost,
  boostedPick,
  boostedSlots,
  rarityFallbackOrder,
  rarityRank,
  EXTRA_STANDARD_PACK_SHARDS,
  packOddsSchema,
  resetsPity,
  finishOddsSchema,
  pickEdition,
  rollFinish,
  rollRarity,
  PITY_THRESHOLD,
  classicPackExpectation,
  distToSlotOdds,
  slotDistribution,
  withFallback,
  withPity,
  type Finish,
  type Rarity,
} from '@pixpedia/shared';
import { logDraw } from './draw-log';
import { ApiError } from '../errors';
import { ECONOMY_OFF, ShopLimitError, takeShopSlot, type EconomyRules } from './economy';
import { packMaxFor } from './retention';
import { currentRotation } from './shop-rotation';
import { trackMissions } from './missions';
import { addSeasonXp } from './season';

export interface PackConfig {
  max: number;
  regenMs: number;
}

export interface OpenPackDeps {
  db: Db;
  /** Entier dans [0, max) : `crypto.randomInt` en production (spec §8.4). */
  randomInt: (max: number) => number;
  now: () => Date;
  pack: PackConfig;
  /** Règles d'économie (limite hebdomadaire de la boutique) ; coupées par défaut. */
  rules?: EconomyRules;
}

export interface DrawnCard {
  cardId: number;
  gameId: number;
  rarity: Rarity;
  finish: Finish;
  isBound: boolean;
  isNew: boolean;
  /** Édition tirée (remake, remaster, portage), absente ou `null` pour l'original. */
  editionGameId?: number | null;
  /** Édition Saison (pack de saison) : carte liée, sceau de la saison. */
  seasonId?: number;
  /** Édition Combat (pack de combat) : mêmes stats, cadre acier. */
  combat?: boolean;
  /** Variante VIP (pack abonné Pixpedia+) : cadre or, toujours liée, mêmes stats. */
  vip?: boolean;
  /** Édition Arène d'un événement (pack thématique) : liée, nom de l'événement sur la carte. */
  eventId?: number;
}

export interface OpenPackResult {
  openingId: number;
  /** Toutes les cartes : à ne JAMAIS renvoyer telles quelles au client (règle anti-fuite). */
  cards: DrawnCard[];
  /** Nombre de cartes déjà révélées (rejeu après un rechargement). */
  revealedCount: number;
  replayed: boolean;
  packsAvailable: number;
  nextPackAt: Date | null;
  pityCounter: number;
  shards: number;
}

/** Tirages maximum par rareté pour éviter un doublon dans le même pack. */
const MAX_REDRAWS = 20;

/**
 * Ouvre un pack dans une transaction (spec §8.3). Le résultat n'existe qu'après le COMMIT ;
 * rejouer la même clé d'idempotence renvoie le tirage enregistré.
 * Packs gratuits ⇒ cartes libres (`is_bound = false`) : aucun paiement, règle JONUM respectée.
 */
export async function openPack(
  deps: OpenPackDeps,
  userId: number,
  packTypeId: number,
  idempotencyKey: string,
  useShards = false,
): Promise<OpenPackResult> {
  const { db, randomInt, pack } = deps;
  const now = deps.now();

  return db.transaction(async (tx) => {
    // 1. Verrou sur le joueur : deux ouvertures simultanées passent l'une après l'autre.
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');

    // Stock maximum du joueur (bonus de l'Or de la saison précédente, 01/11).
    const userPack = {
      ...pack,
      max: await packMaxFor(tx, userId, pack.max, deps.rules ?? ECONOMY_OFF, now),
    };
    const stock = computePackStock(
      { available: user.packsAvailable, updatedAt: user.packsUpdatedAt },
      now,
      userPack,
    );

    // 2. Rejeu de la même requête (double clic, réseau) : on renvoie le tirage déjà fait.
    const [previous] = await tx
      .select()
      .from(packOpenings)
      .where(and(eq(packOpenings.userId, userId), eq(packOpenings.idempotencyKey, idempotencyKey)));
    if (previous) {
      return {
        openingId: previous.id,
        cards: previous.cards as DrawnCard[],
        revealedCount: previous.revealedCount,
        replayed: true,
        packsAvailable: stock.available,
        nextPackAt: stock.nextPackAt,
        pityCounter: user.pityCounter,
        shards: user.shards,
      };
    }

    // 3. Stock ou éclats.
    const [type] = await tx.select().from(packTypes).where(eq(packTypes.id, packTypeId));
    if (!type || !type.isActive) throw new ApiError(404, 'pack_type_not_found');
    const odds = packOddsSchema.parse(type.odds);
    const finishOdds = finishOddsSchema.parse(type.finishOdds);
    // Pack gratuit : pris sur le stock, ou payé en éclats si le joueur le demande (spec §5.6).
    // Les éclats se gagnent en jouant : aucun argent réel, les cartes restent libres.
    const fromStock = type.cost === 0 && stock.available > 0 && !useShards;
    let shardCost = fromStock ? 0 : type.cost === 0 ? EXTRA_STANDARD_PACK_SHARDS : type.cost;
    // Boutique en rotation (01/11, `FEATURE_SHOP_ROTATION`, admins d'abord) : seulement les packs
    // de la semaine (prix de base) et du jour (remisés).
    const rotRules = deps.rules ?? ECONOMY_OFF;
    if (
      (type.filter as { set?: unknown }).set &&
      (rotRules.flags.FEATURE_SHOP_ROTATION || user.role === 'admin')
    ) {
      const rot = await currentRotation(tx, rotRules, now);
      const daily = rot.daily.find((d) => d.code === type.code);
      if (!daily && !rot.weekly.includes(type.code)) {
        throw new ApiError(409, 'shop_pack_unavailable');
      }
      if (daily) shardCost = discountedCost(type.cost, daily.discount);
    }
    if (type.cost === 0 && stock.available < 1 && !useShards) {
      throw new ApiError(409, 'no_packs_available');
    }
    if (user.shards < shardCost) throw new ApiError(409, 'not_enough_shards');
    // Boutique limitée : 10 packs payés en éclats par semaine au plus (spec §26.6).
    if (shardCost > 0) {
      try {
        await takeShopSlot(tx, userId, deps.rules ?? ECONOMY_OFF, now);
      } catch (err) {
        if (err instanceof ShopLimitError) throw new ApiError(409, err.code);
        throw err;
      }
    }

    // Pool : `draw_pool` pour le pack standard ; pour un pack de set, les cartes du set de la
    // série en cours, directement dans `set_cards` (spec §5.5, aucune copie du pool).
    const setFilter = (type.filter as { set?: { type: string; key: string } }).set;
    let setId: number | null = null;
    if (setFilter) {
      const [found] = await tx
        .select({ id: sets.id })
        .from(sets)
        .where(
          and(
            eq(sets.type, setFilter.type),
            eq(sets.key, setFilter.key),
            eq(sets.seriesId, sql`(select id from series order by id desc limit 1)`),
          ),
        );
      if (!found) throw new ApiError(404, 'pack_type_not_found');
      setId = found.id;
    }
    const counts = new Map(
      (setId
        ? await tx
            .select({ rarity: setDrawCounts.rarity, n: setDrawCounts.n })
            .from(setDrawCounts)
            .where(eq(setDrawCounts.setId, setId))
        : await tx
            .select({ rarity: drawPoolCounts.rarity, n: drawPoolCounts.n })
            .from(drawPoolCounts)
            .where(eq(drawPoolCounts.packTypeId, type.id))
      ).map((c) => [c.rarity as Rarity, c.n]),
    );
    // Une requête indexée par tentative (≈ 0,1 ms), mémorisée : charger tout le pool éligible
    // coûtait ≈ 90 ms par pack classique et jusqu'à 0,8 s pour un gros set (mesuré le 05/12).
    // Un jeu retiré par la modération (quarantaine, exclusion) depuis le dernier calcul de
    // série n'est jamais tiré : la case est ignorée et on retire au sort.
    const seen = new Map<string, { cardId: number } | undefined>();
    const cardAt = async (rarity: Rarity, idx: number) => {
      const key = `${rarity}:${idx}`;
      if (seen.has(key)) return seen.get(key);
      const { rows } = await tx.execute<{ card_id: number }>(
        setId
          ? sql`select sc.card_id from set_cards sc
                join cards c on c.id = sc.card_id join games g on g.id = c.game_id
                where sc.set_id = ${setId} and sc.rarity = ${rarity} and sc.draw_idx = ${idx}
                  and g.status = 'eligible'`
          : sql`select dp.card_id from draw_pool dp
                join cards c on c.id = dp.card_id join games g on g.id = c.game_id
                where dp.pack_type_id = ${type.id} and dp.rarity = ${rarity} and dp.idx = ${idx}
                  and g.status = 'eligible'`,
      );
      const row = rows[0] ? { cardId: Number(rows[0].card_id) } : undefined;
      seen.set(key, row);
      return row;
    };

    // Cartes boostées du pack classique, à rareté égale (shared `boostedSlots`) : franchise
    // favorite ×`favorite.drawWeight` (31/10) et liste de souhaits ×`wishlist.drawWeight` (01/11),
    // chacun derrière son lot. Les taux de rareté ne changent pas.
    const rules = deps.rules ?? ECONOMY_OFF;
    const isAdmin = user.role === 'admin';
    const boosts = new Map<Rarity, Map<number, number>>();
    const boost = (rarity: Rarity, cardId: number, w: number) => {
      const m = boosts.get(rarity) ?? new Map<number, number>();
      m.set(cardId, (m.get(cardId) ?? 1) * w);
      boosts.set(rarity, m);
    };
    if (rules.enabled && !setId) {
      const favWeight = rules.config['favorite.drawWeight'];
      if (
        favWeight > 1 &&
        user.favoriteFranchiseId &&
        (rules.flags.FEATURE_FAVORITE_BOOST || isAdmin)
      ) {
        const { rows } = await tx.execute<{ card_id: number; rarity: Rarity }>(sql`
          select dp.card_id, dp.rarity from draw_pool dp
          join cards c on c.id = dp.card_id join games g on g.id = c.game_id
          join game_franchises gf on gf.game_id = c.game_id and gf.franchise_id = ${user.favoriteFranchiseId}
          where dp.pack_type_id = ${type.id} and g.status = 'eligible'
          group by dp.card_id, dp.rarity
        `);
        for (const r of rows) boost(r.rarity, Number(r.card_id), favWeight);
      }
      const wishWeight = rules.config['wishlist.drawWeight'];
      if (wishWeight > 1 && (rules.flags.FEATURE_WISHLIST_BOOST || isAdmin)) {
        const { rows } = await tx.execute<{ card_id: number; rarity: Rarity }>(sql`
          select dp.card_id, dp.rarity from draw_pool dp
          join wishlist w on w.card_id = dp.card_id and w.user_id = ${userId}
          join cards c on c.id = dp.card_id join games g on g.id = c.game_id
          where dp.pack_type_id = ${type.id} and g.status = 'eligible'
          group by dp.card_id, dp.rarity
        `);
        for (const r of rows) boost(r.rarity, Number(r.card_id), wishWeight);
      }
    }

    // 4. Tirage des 5 emplacements. Si une rareté manque au pool (ou n'a plus de carte
    // différente), on essaie en dessous puis au-dessus : utile aux packs thématiques.
    const drawn: { cardId: number; rarity: Rarity; finish: Finish }[] = [];
    for (let slot = 0; slot < PACK_SIZE; slot++) {
      let rolled = rollRarity(odds[slot]!, randomInt);
      if (slot === PACK_SIZE - 1) rolled = applyPity(rolled, user.pityCounter);

      let pick: { cardId: number; rarity: Rarity } | null = null;
      for (const rarity of rarityFallbackOrder(rolled)) {
        const n = counts.get(rarity) ?? 0;
        const list = [...(boosts.get(rarity) ?? [])].map(([cardId, weight]) => ({
          cardId,
          weight,
        }));
        const slots = boostedSlots(n, list);
        for (let attempt = 0; n > 0 && !pick && attempt < MAX_REDRAWS; attempt++) {
          const p = boostedPick(randomInt(slots) + 1, n, list);
          const row = 'poolIdx' in p ? await cardAt(rarity, p.poolIdx) : p;
          if (row && !drawn.some((d) => d.cardId === row.cardId))
            pick = { cardId: row.cardId, rarity };
        }
        if (pick) break;
      }
      if (!pick) throw new ApiError(503, 'draw_pool_unavailable');
      drawn.push({ ...pick, finish: rollFinish(randomInt, finishOdds) });
    }

    // 4 bis. Premier pack d'un nouveau joueur (§26.10) : un jeu de sa franchise favorite,
    // Combo ou mieux si possible, à la place de la dernière carte.
    let rule: string | null = null;
    if (rules.enabled && !setId && user.favoriteFranchiseId) {
      const [first] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(packOpenings)
        .where(eq(packOpenings.userId, userId));
      if (first!.n === 0) {
        const { rows: candidates } = await tx.execute<{ card_id: number; rarity: Rarity }>(sql`
          select dp.card_id, dp.rarity from draw_pool dp
          join cards c on c.id = dp.card_id
          join game_franchises gf on gf.game_id = c.game_id and gf.franchise_id = ${user.favoriteFranchiseId}
          where dp.pack_type_id = ${type.id}
          order by dp.card_id
        `);
        const free = candidates.filter((c) => !drawn.some((d) => d.cardId === c.card_id));
        const strong = free.filter((c) => rarityRank(c.rarity) >= rarityRank('combo'));
        const pool = strong.length ? strong : free;
        if (pool.length) {
          rule = 'premier pack (franchise favorite)';
          const pick = pool[randomInt(pool.length)]!;
          drawn[PACK_SIZE - 1] = {
            cardId: pick.card_id,
            rarity: pick.rarity,
            finish: drawn[PACK_SIZE - 1]!.finish,
          };
        }
      }
    }

    // 5. Collection : une carte est « nouvelle » si le joueur ne l'avait dans aucune finition
    //    classique (une version Saison est un autre album).
    const ids = drawn.map((d) => d.cardId);
    const owned = new Set(
      (
        await tx
          .select({ cardId: userCards.cardId })
          .from(userCards)
          .where(
            and(
              eq(userCards.userId, userId),
              inArray(userCards.cardId, ids),
              isNull(userCards.seasonId),
            ),
          )
      ).map((r) => r.cardId),
    );
    // Règle JONUM : un pack qui lie ses cartes (VIP, événement…) les lie quelle que soit la finition.
    const isBound = type.bindsCards;
    const gameIds = new Map(
      (
        await tx
          .select({ id: cards.id, gameId: cards.gameId })
          .from(cards)
          .where(inArray(cards.id, ids))
      ).map((c) => [c.id, c.gameId]),
    );
    // Édition de chaque carte (spec §3.3 bis) : l'original ou une de ses versions, au hasard
    // en proportion des votes. Les versions exclues pour leur contenu ne sont jamais tirées.
    const roots = [...new Set(gameIds.values())];
    const { rows: versionRows } = await tx.execute<{ id: number; root: number; votes: number }>(sql`
      select g.id, coalesce(g.edition_parent_id, g.id) as root, g.total_rating_count as votes
      from games g
      where (g.id = any(${sql.param(roots)}::int[]) or g.edition_parent_id = any(${sql.param(roots)}::int[]))
        and g.status <> 'quarantine' and coalesce(g.status_reason, '') not like 'content:%'
    `);
    const versionsOf = new Map<number, { gameId: number; votes: number }[]>();
    for (const v of versionRows) {
      const list = versionsOf.get(v.root) ?? [];
      list.push({ gameId: v.id, votes: v.votes });
      versionsOf.set(v.root, list);
    }
    const editionOf = (gameId: number): number | null => {
      const versions = versionsOf.get(gameId);
      if (!versions || versions.length < 2) return null;
      const picked = pickEdition(versions, randomInt);
      return picked === gameId ? null : picked;
    };

    // Ordre de révélation, décidé par le serveur : la carte la plus rare du pack en dernier.
    const result: DrawnCard[] = drawn
      .map((d, slot) => {
        const gameId = gameIds.get(d.cardId) as number;
        return {
          ...d,
          gameId,
          isBound,
          isNew: !owned.has(d.cardId),
          editionGameId: editionOf(gameId),
          slot,
        };
      })
      .sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity) || a.slot - b.slot)
      .map(({ slot: _slot, ...c }) => c);

    // 6. Garantie, stock, éclats.
    const pityCounter = resetsPity(drawn.map((d) => d.rarity)) ? 0 : user.pityCounter + 1;
    const after = fromStock
      ? computePackStock(
          // Stock plein : computePackStock a déjà remis updatedAt à maintenant.
          { available: stock.available - 1, updatedAt: stock.updatedAt },
          now,
          userPack,
        )
      : stock;
    const shards = user.shards - shardCost;
    await tx
      .update(users)
      .set({
        pityCounter,
        packsAvailable: after.available,
        packsUpdatedAt: after.updatedAt,
        shards,
      })
      .where(eq(users.id, userId));

    // 7. Journal du tirage.
    const [opening] = await tx
      .insert(packOpenings)
      .values({ userId, packTypeId: type.id, idempotencyKey, cards: result, openedAt: now })
      .returning({ id: packOpenings.id });
    // Journal du tirage (audit A3) : taux appliqués après garantie et repli, pool, garantie.
    const available = (r: Rarity) => (counts.get(r) ?? 0) > 0;
    await logDraw(tx, {
      openingId: opening!.id,
      userId,
      packTypeId: type.id,
      category: setId ? 'boutique' : 'classique',
      odds: odds.map((o, slot) => {
        let d = slotDistribution(o);
        if (slot === PACK_SIZE - 1 && user.pityCounter >= PITY_THRESHOLD) d = withPity(d);
        return distToSlotOdds(withFallback(d, available));
      }),
      published: type.odds,
      pool: Object.fromEntries(counts),
      result: drawn.map((d) => d.rarity),
      expected: classicPackExpectation(odds, user.pityCounter, available).expected,
      pityBefore: user.pityCounter,
      pityAfter: pityCounter,
      rule,
      now,
    });
    // L'annonce d'un Hall of Fame (card_drop_hof) n'est écrite qu'à la révélation de la carte.
    await trackMissions(
      tx,
      userId,
      [{ type: 'pack_opened', count: 1 }],
      deps.rules ?? ECONOMY_OFF,
      now,
    );
    // XP du passe : 1 par pack de base (§26.8).
    const season = deps.rules?.season ?? null;
    if (season && !setId)
      await addSeasonXp(tx, userId, season, season.eco['pass.xp'].classicPack, now);
    if (shardCost > 0) {
      await tx.insert(currencyLedger).values({
        userId,
        currency: 'shards',
        delta: -shardCost,
        reason: 'pack_purchase',
        refId: opening!.id,
      });
    }

    return {
      openingId: opening!.id,
      cards: result,
      revealedCount: 0,
      replayed: false,
      packsAvailable: after.available,
      nextPackAt: after.nextPackAt,
      pityCounter,
      shards,
    };
  });
}

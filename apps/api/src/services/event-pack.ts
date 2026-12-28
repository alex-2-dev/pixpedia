import { and, asc, eq, sql } from 'drizzle-orm';
import { events, packOpenings, packTypes, users, type Db } from '@pixpedia/db';
import {
  PACK_SIZE,
  rarityFallbackOrder,
  rarityRank,
  packOddsSchema,
  rollRarity,
  classicPackExpectation,
  distToSlotOdds,
  eventPackSlot,
  slotDistribution,
  withFallback,
  startOfParisDay,
  type EventPackSlot,
  type Rarity,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { configOf, findEvent, type EventRow } from './event-planner';
import { joinEvent } from './events';
import type { DrawnCard, OpenPackResult } from './open-pack';
import { logDraw } from './draw-log';

/** Type de pack des événements thématiques (une ligne `pack_types`, hors boutique). */
export const EVENT_PACK_CODE = 'event';

/** Packs de cet événement déjà ouverts aujourd'hui (jour de Paris) par le joueur. */
async function eventPacksOpenedToday(
  db: Pick<Db, 'execute'>,
  userId: number,
  eventId: number,
  now: Date,
): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from pack_openings o
    join pack_types t on t.id = o.pack_type_id and t.code = ${EVENT_PACK_CODE}
    where o.user_id = ${userId} and o.opened_at >= ${startOfParisDay(now)}
      and exists (select 1 from jsonb_array_elements(o.cards) x where x ->> 'eventId' = ${String(eventId)})
  `);
  return rows[0]!.n;
}

/**
 * Packs du jour des événements en cours, pour l'affichage (accueil, alertes). L'ouverture refait
 * ses propres contrôles dans sa transaction (`openEventPack`).
 */
export async function eventPackSlots(
  db: Db,
  userId: number,
  now: Date,
): Promise<{ event: EventRow; slot: EventPackSlot }[]> {
  const active = await db
    .select()
    .from(events)
    .where(and(eq(events.status, 'active'), eq(events.type, 'thematic')))
    .orderBy(asc(events.startsAt));
  if (!active.length) return [];
  const [user] = await db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return [];
  const out: { event: EventRow; slot: EventPackSlot }[] = [];
  for (const event of active) {
    const cfg = configOf(event);
    if (!cfg.pool?.dailyPacks) continue;
    const opened = await eventPacksOpenedToday(db, userId, event.id, now);
    out.push({
      event,
      slot: eventPackSlot(
        {
          dailyPacks: cfg.pool.dailyPacks,
          accountAgeDays: cfg.economy.accountAgeDays,
          endsAt: event.endsAt,
        },
        user.createdAt,
        opened,
        now,
      ),
    });
  }
  return out;
}

/**
 * Pack thématique temporaire (lot 7, §18.10) : gratuit, `pool.dailyPacks` par jour et par
 * joueur pendant l'événement, 5 cartes tirées dans les sets du thème (genres, thèmes,
 * franchises, plateformes de la série en cours) aux taux du pack classique. La dernière carte
 * est en **Édition Arène** de l'événement (toujours liée) ; les autres sont libres, comme dans
 * le pack gratuit. Même ouverture et même révélation que les autres packs (anti-fuite).
 */
export async function openEventPack(
  deps: { db: Db; randomInt: (max: number) => number; now: () => Date },
  userId: number,
  code: string,
  idempotencyKey: string,
): Promise<OpenPackResult> {
  const { db, randomInt } = deps;
  const now = deps.now();
  const e = await findEvent(db, code);
  if (e.type !== 'thematic' || e.status !== 'active') throw new ApiError(409, 'event_closed');
  const cfg = configOf(e);
  if (!cfg.pool) throw new ApiError(409, 'event_closed');
  const pool = cfg.pool;
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [type] = await tx.select().from(packTypes).where(eq(packTypes.code, EVENT_PACK_CODE));
    if (!type) throw new ApiError(404, 'pack_type_not_found');
    const base = {
      packsAvailable: user.packsAvailable,
      nextPackAt: null,
      pityCounter: user.pityCounter,
      shards: user.shards,
    };
    const [previous] = await tx
      .select()
      .from(packOpenings)
      .where(and(eq(packOpenings.userId, userId), eq(packOpenings.idempotencyKey, idempotencyKey)));
    if (previous) {
      return {
        ...base,
        openingId: previous.id,
        cards: previous.cards as DrawnCard[],
        revealedCount: previous.revealedCount,
        replayed: true,
      };
    }
    if (now.getTime() - user.createdAt.getTime() < cfg.economy.accountAgeDays * 86_400_000) {
      throw new ApiError(409, 'event_account_too_new', { days: cfg.economy.accountAgeDays });
    }
    if ((await eventPacksOpenedToday(tx, userId, e.id, now)) >= pool.dailyPacks)
      throw new ApiError(409, 'event_pack_daily');

    // Pool du thème : cartes des sets demandés, jeux éligibles, comptées par rareté.
    const crit = (t: string, keys: string[]) =>
      keys.length ? sql`(s.type = ${t} and s.key = any(${sql.param(keys)}::text[]))` : null;
    const parts = [
      crit('genre', pool.genres),
      crit('theme', pool.themes),
      crit('franchise', pool.franchises),
      crit('platform', pool.platforms),
    ].filter((x): x is NonNullable<typeof x> => x !== null);
    if (!parts.length) throw new ApiError(409, 'event_closed');
    // Pool du thème (série en cours, jeux éligibles) : compté par rareté, puis chaque carte
    // tirée par position au hasard. Rien n'est chargé en entier (un thème peut avoir 90 000 cartes).
    const poolSql = sql`
      select distinct c.id as card_id, c.game_id, c.rarity
      from sets s join set_cards sc on sc.set_id = s.id join cards c on c.id = sc.card_id
      join games g on g.id = c.game_id
      where s.series_id = (select max(id) from series) and g.status = 'eligible'
        and (${sql.join(parts, sql` or `)})
    `;
    const { rows: counts } = await tx.execute<{ rarity: Rarity; n: number }>(
      sql`select rarity, count(*)::int as n from (${poolSql}) p group by rarity`,
    );
    const countOf = new Map(counts.map((c) => [c.rarity, c.n]));
    if (!counts.length) throw new ApiError(409, 'event_pool_empty');
    const used = new Set<number>();
    const drawn: { cardId: number; gameId: number; rarity: Rarity }[] = [];
    // Audit A3 : les taux publiés du pack (sa ligne `pack_types`), jamais ceux du classique en dur.
    const odds = packOddsSchema.parse(type.odds);
    for (let slot = 0; slot < PACK_SIZE; slot++) {
      const rolled = rollRarity(odds[slot]!, randomInt);
      // Rareté absente du thème : la plus proche (en dessous, puis au-dessus).
      const rarity = [rolled, ...rarityFallbackOrder(rolled)].find(
        (r) => (countOf.get(r) ?? 0) > 0,
      )!;
      const n = countOf.get(rarity)!;
      // Quelques essais pour éviter un doublon dans le même pack (petit pool : doublon accepté).
      let pick: { card_id: number; game_id: number; rarity: Rarity } | undefined;
      for (let tries = 0; tries < 4 && (!pick || used.has(pick.card_id)); tries++) {
        const { rows } = await tx.execute<{ card_id: number; game_id: number; rarity: Rarity }>(
          sql`select * from (${poolSql}) p where p.rarity = ${rarity} order by p.card_id offset ${randomInt(n)} limit 1`,
        );
        pick = rows[0];
      }
      used.add(pick!.card_id);
      drawn.push({ cardId: pick!.card_id, gameId: pick!.game_id, rarity: pick!.rarity });
    }
    const { rows: ownedRows } = await tx.execute<{ card_id: number }>(sql`
      select distinct card_id from user_cards where user_id = ${userId} and season_id is null
        and card_id = any(${sql.param(drawn.map((d) => d.cardId))}::int[])
    `);
    const owned = new Set(ownedRows.map((r) => r.card_id));
    // Ordre des emplacements, gardé pour le journal avant le tri de révélation.
    const slotOrder = drawn.map((d) => d.rarity);
    const sorted = drawn.sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity));
    const cards: DrawnCard[] = sorted.map((d, i) => {
      const arena = i === sorted.length - 1;
      return {
        cardId: d.cardId,
        gameId: d.gameId,
        rarity: d.rarity,
        finish: arena ? ('arena' as const) : ('normal' as const),
        isBound: arena,
        isNew: !owned.has(d.cardId),
        // Seul l'exemplaire en Édition Arène est rattaché à l'événement (contrainte de la base).
        ...(arena ? { eventId: e.id } : {}),
      };
    });
    const [opening] = await tx
      .insert(packOpenings)
      .values({ userId, packTypeId: type.id, idempotencyKey, cards, openedAt: now })
      .returning({ id: packOpenings.id });
    // Journal du tirage (audit A3) : repli sur les raretés présentes dans le thème.
    const available = (r: Rarity) => (countOf.get(r) ?? 0) > 0;
    await logDraw(tx, {
      openingId: opening!.id,
      userId,
      packTypeId: type.id,
      category: 'événement',
      odds: odds.map((o) => distToSlotOdds(withFallback(slotDistribution(o), available))),
      published: type.odds,
      pool: Object.fromEntries(countOf),
      result: slotOrder,
      expected: classicPackExpectation(odds, 0, available).expected,
      rule: null,
      now,
    });
    await joinEvent(tx, e.id, userId, now);
    return { ...base, openingId: opening!.id, cards, revealedCount: 0, replayed: false };
  });
}

import { and, eq, sql } from 'drizzle-orm';
import {
  currencyLedger,
  dropEvents,
  enqueueBotEvent,
  packOpenings,
  packTypes,
  users,
  type Db,
} from '@pixpedia/db';
import { ECONOMY_DEFAULTS, recycleCurrency, recyclableCopies, type Finish } from '@pixpedia/shared';
import { ApiError } from '../errors';
import {
  ECONOMY_OFF,
  addRecycled,
  copiesWithinCap,
  lockRecycleWeek,
  recycleUnit,
  type EconomyRules,
} from './economy';
import { recordReveal } from './activity';
import { trackMissions } from './missions';
import type { DrawnCard } from './open-pack';
import { lockUserSeason } from './season';
import { onFactionCardRevealed } from './factions';
import { afterSeasonCard } from './season-rewards';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Carte de saison (spec §26.3) : Édition Saison liée, un seul exemplaire par carte. Un doublon
 * devient des jetons de saison (barème `seasonTokens.perDuplicate`) ; le set complet est daté
 * à la seconde (classement). Barème de la saison en cours, ou par défaut si elle est finie.
 */
async function revealSeasonCard(
  tx: Tx,
  userId: number,
  card: DrawnCard,
  seasonId: number,
  obtainedAt: Date,
  rules: EconomyRules,
  now: Date,
): Promise<void> {
  const { rows } = await tx.execute<{ id: number }>(sql`
    insert into user_cards (user_id, card_id, finish, is_bound, season_id, first_obtained_at)
    values (${userId}, ${card.cardId}, 'normal', true, ${seasonId}, ${obtainedAt})
    on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat, vip)
    do nothing
    returning id
  `);
  await lockUserSeason(tx, userId, seasonId);
  if (!rows.length) {
    const eco = rules.season?.season.id === seasonId ? rules.season.eco : ECONOMY_DEFAULTS;
    const tokens = eco['seasonTokens.perDuplicate'][card.rarity];
    await tx.execute(sql`
      update user_seasons set tokens = tokens + ${tokens}
      where user_id = ${userId} and season_id = ${seasonId}
    `);
    return;
  }
  if (rules.season?.season.id === seasonId) {
    await onFactionCardRevealed(
      tx,
      userId,
      rules.season.season,
      card.cardId,
      rules.season.eco,
      now,
    );
  }
  await afterSeasonCard(tx, userId, seasonId, rules.season, now);
}

export interface RevealResult {
  /** Cartes révélées jusqu'ici, dans l'ordre. */
  cards: DrawnCard[];
  total: number;
}

/**
 * Révèle les cartes d'une ouverture jusqu'à `upTo` (exclu), dans l'ordre : on ne peut pas
 * sauter en avant (règle anti-fuite). Les Hall of Fame nouvellement révélés sont annoncés
 * à la communauté (card_drop_hof) à ce moment-là, jamais avant.
 */
export async function revealOpening(
  db: Db,
  userId: number,
  openingId: number,
  upTo: number,
  now: Date = new Date(),
  rules: EconomyRules = ECONOMY_OFF,
): Promise<RevealResult> {
  return db.transaction(async (tx) => {
    const [opening] = await tx
      .select()
      .from(packOpenings)
      .where(and(eq(packOpenings.id, openingId), eq(packOpenings.userId, userId)))
      .for('update');
    if (!opening) throw new ApiError(404, 'opening_not_found');
    const cards = opening.cards as DrawnCard[];
    const target = Math.min(upTo, cards.length);
    if (target > opening.revealedCount + 1 && upTo !== Infinity) {
      throw new ApiError(409, 'reveal_out_of_order');
    }
    if (target > opening.revealedCount) {
      const newly = cards.slice(opening.revealedCount, target);
      const [packType] = await tx
        .select({ bindsCards: packTypes.bindsCards })
        .from(packTypes)
        .where(eq(packTypes.id, opening.packTypeId));
      const [settings] = await tx
        .select({ autoRecycleStarter: users.autoRecycleStarter })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      // Recyclage automatique des Starter : nouveau barème et plafond de la semaine (§26.6).
      const allowance = settings?.autoRecycleStarter
        ? await lockRecycleWeek(tx, userId, rules, now)
        : null;
      const starterUnit = recycleUnit(rules, 'starter');
      let autoRecycled = 0;
      for (const card of newly) {
        if (card.seasonId) {
          await revealSeasonCard(tx, userId, card, card.seasonId, opening.openedAt, rules, now);
          continue;
        }
        const isBound = card.isBound ?? packType?.bindsCards ?? false;
        const { rows } = await tx.execute<{
          id: number;
          quantity: number;
          for_trade: number;
          locked: number;
        }>(sql`
          insert into user_cards (user_id, card_id, finish, is_bound, combat, vip, event_id, first_obtained_at)
          values (${userId}, ${card.cardId}, ${card.finish}, ${isBound}, ${card.combat ?? false}, ${(card.vip ?? false) && isBound}, ${card.eventId ?? null}, ${opening.openedAt})
          on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat, vip)
          do update set quantity = user_cards.quantity + 1
          returning id, quantity, for_trade, locked_quantity as locked
        `);
        // Édition de l'exemplaire (remake, remaster, portage) : l'original n'est pas noté.
        if (card.editionGameId) {
          // Débloquée pour « Afficher comme », même si l'exemplaire est recyclé ensuite.
          await tx.execute(sql`
            insert into user_edition_unlocks (user_id, card_id, game_id, unlocked_at)
            values (${userId}, ${card.cardId}, ${card.editionGameId}, ${now})
            on conflict do nothing
          `);
          await tx.execute(sql`
            insert into user_card_editions (user_card_id, game_id) values (${rows[0]!.id}, ${card.editionGameId})
            on conflict (user_card_id, game_id) do update set quantity = user_card_editions.quantity + 1
          `);
        }
        // Réglage du profil : un doublon Starter part directement en éclats (spec §5.6).
        const row = rows[0]!;
        const copy = { ...row, forTrade: row.for_trade, isBound, finish: card.finish as Finish };
        if (
          allowance &&
          card.rarity === 'starter' &&
          recyclableCopies(copy) >= 1 &&
          copiesWithinCap(allowance, starterUnit, 1) === 1
        ) {
          const currency = recycleCurrency(copy);
          await addRecycled(tx, userId, allowance, starterUnit);
          autoRecycled++;
          await tx.execute(sql`
            update user_cards set quantity = quantity - 1
            where user_id = ${userId} and card_id = ${card.cardId} and finish = ${card.finish}
              and is_bound = ${isBound} and event_id is null and not forged and season_id is null
              and combat = ${card.combat ?? false} and vip = ${(card.vip ?? false) && isBound}
          `);
          await tx.insert(currencyLedger).values({
            userId,
            currency,
            delta: starterUnit,
            reason: 'recycle',
            refId: card.cardId,
          });
          await tx
            .update(users)
            .set(
              currency === 'shards'
                ? { shards: sql`${users.shards} + ${starterUnit}` }
                : { boundShards: sql`${users.boundShards} + ${starterUnit}` },
            )
            .where(eq(users.id, userId));
        }
      }
      // Missions : cartes révélées (rareté, nouvelle) et doublons recyclés automatiquement.
      await trackMissions(
        tx,
        userId,
        [
          ...newly.map((c) => ({
            type: 'card_revealed' as const,
            rarity: c.rarity,
            isNew: c.isNew,
          })),
          ...(autoRecycled ? [{ type: 'recycled' as const, copies: autoRecycled }] : []),
        ],
        rules,
        now,
      );
      await recordReveal(tx, userId, newly, now);
      const hofs = newly.filter((c) => c.rarity === 'hof');
      if (hofs.length) {
        await tx
          .insert(dropEvents)
          .values(
            hofs.map((c) => ({ kind: 'card_drop_hof', userId, cardId: c.cardId, createdAt: now })),
          );
        // Annonce du bot dans #drops et #hall-of-fame (avec l'image de l'exemplaire).
        for (const c of hofs) {
          const { rows: copy } = await tx.execute<{ id: number }>(sql`
            select id from user_cards where user_id = ${userId} and card_id = ${c.cardId}
            order by (season_id is null) desc, id desc limit 1
          `);
          await enqueueBotEvent(
            tx,
            'card_drop_hof',
            { userId, cardId: c.cardId, copyId: copy[0] ? Number(copy[0].id) : null },
            now,
          );
        }
      }
      await tx
        .update(packOpenings)
        .set({ revealedCount: target })
        .where(eq(packOpenings.id, openingId));
    }
    return { cards: cards.slice(0, Math.max(target, opening.revealedCount)), total: cards.length };
  });
}

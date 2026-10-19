import { randomInt } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  currencyLedger,
  eventCollections,
  eventMatches,
  eventParticipants,
  eventPredictions,
  events,
  userEventCards,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { groupPick, isRankedAccount, type EventStatus } from '@pixpedia/shared';
import { ApiError } from '../errors';
import { notify } from './community';
import { configOf, findEvent, logEvent, type EventRow } from './event-planner';
import { discordOf, groupIds } from './linked-accounts';
import { addSeasonXp, seasonContext } from './season';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

/**
 * Événements côté joueurs (lot 7, `FEATURE_EVENTS`, §18.2-18.7) : pronostics gratuits et
 * verrouillés à l'heure du match, résultats confirmés par 2 admins, packs d'événement (cartes
 * d'équipe liées, en priorité celles qui manquent), bonus outsider plafonné, XP du passe.
 * Vocabulaire : « pronostic » et « points », jamais « mise », « cote » ou « gain ».
 */

const VISIBLE: EventStatus[] = ['scheduled', 'active', 'results', 'ended'];

export async function joinEvent(tx: Exec, eventId: number, userId: number, now: Date) {
  await tx
    .insert(eventParticipants)
    .values({ eventId, userId, joinedAt: now })
    .onConflictDoNothing();
}

/** Liste des événements : en cours, à venir (programmés), puis les 10 derniers terminés. */
export async function listEvents(db: Db) {
  const rows = await db
    .select()
    .from(events)
    .where(sql`${events.status} = any(${sql.param(VISIBLE)}::text[])`)
    .orderBy(asc(events.startsAt));
  const view = (e: EventRow) => ({
    code: e.code,
    name: e.name,
    type: e.type,
    status: e.status,
    description: e.description,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
  });
  return {
    current: rows.filter((e) => e.status === 'active' || e.status === 'results').map(view),
    upcoming: rows.filter((e) => e.status === 'scheduled').map(view),
    past: rows
      .filter((e) => e.status === 'ended')
      .slice(-10)
      .reverse()
      .map(view),
  };
}

async function visibleEvent(db: Db, code: string, admin: boolean) {
  const e = await findEvent(db, code);
  if (!admin && !VISIBLE.includes(e.status as EventStatus))
    throw new ApiError(404, 'event_not_found');
  return e;
}

/** Page d'un événement : matchs (avec mon pronostic), collections (mes cartes), mes points. */
export async function eventPage(db: Db, userId: number, code: string, admin: boolean, now: Date) {
  const e = await visibleEvent(db, code, admin);
  const cfg = configOf(e);
  const { rows: matches } = await db.execute<{
    id: number;
    phase: string;
    starts_at: Date;
    team_a: string;
    team_b: string;
    outsider: string | null;
    status: string;
    winner: string | null;
    confirmed: boolean;
    pick: string | null;
    picks_a: number;
    picks_b: number;
  }>(sql`
    select m.id, m.phase, m.starts_at, m.team_a, m.team_b, m.outsider, m.status,
      case when m.confirmed_by is not null then m.winner end as winner,
      m.confirmed_by is not null as confirmed,
      (select pick from event_predictions p where p.match_id = m.id and p.user_id = ${userId}) as pick,
      (select count(*)::int from event_predictions p where p.match_id = m.id and p.pick = 'a') as picks_a,
      (select count(*)::int from event_predictions p where p.match_id = m.id and p.pick = 'b') as picks_b
    from event_matches m where m.event_id = ${e.id} order by m.starts_at, m.id
  `);
  const collections = await db
    .select()
    .from(eventCollections)
    .where(eq(eventCollections.eventId, e.id))
    .orderBy(asc(eventCollections.idx), asc(eventCollections.id));
  const { rows: cards } = await db.execute<{
    id: number;
    collection_id: number;
    name: string;
    artwork_ref: string | null;
    quantity: number | null;
  }>(sql`
    select c.id, c.collection_id, c.name, c.artwork_ref, u.quantity
    from event_cards c join event_collections k on k.id = c.collection_id
    left join user_event_cards u on u.event_card_id = c.id and u.user_id = ${userId}
    where k.event_id = ${e.id} order by c.id
  `);
  const [me] = await db
    .select()
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, e.id), eq(eventParticipants.userId, userId)));
  const played = matches.filter((m) => m.confirmed && m.pick);
  const correct = played.filter((m) => m.pick === m.winner).length;
  const goal =
    e.type === 'community' && cfg.goal
      ? {
          ...cfg.goal,
          total: (
            await db.execute<{ total: number }>(
              sql`select coalesce(sum(contribution), 0)::int as total from event_participants where event_id = ${e.id}`,
            )
          ).rows[0]!.total,
          mine: me?.contribution ?? 0,
        }
      : null;
  return {
    event: {
      code: e.code,
      name: e.name,
      type: e.type,
      status: e.status,
      description: e.description,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      rewardsAt: e.rewardsAt,
    },
    rules: {
      packSize: cfg.economy.packSize,
      outsiderCoins: cfg.economy.outsiderCoins,
      outsiderCap: cfg.economy.outsiderCap,
      accountAgeDays: cfg.economy.accountAgeDays,
      rewards: cfg.rewards,
      pool: cfg.pool,
    },
    goal,
    me: {
      joined: !!me,
      correct,
      played: played.length,
      outsiderCoins: me?.outsiderCoins ?? 0,
    },
    matches: matches.map((m) => ({
      id: m.id,
      phase: m.phase,
      startsAt: m.starts_at,
      teamA: m.team_a,
      teamB: m.team_b,
      outsider: m.outsider,
      status: m.status,
      winner: m.winner,
      // Pronostics fermés au début du match (verrou serveur, l'heure est celle du serveur).
      open: m.status === 'scheduled' && new Date(m.starts_at) > now && e.status === 'active',
      pick: m.pick,
      // Répartition affichée seulement une fois le match verrouillé (pas d'effet de foule).
      split: new Date(m.starts_at) <= now ? { a: m.picks_a, b: m.picks_b } : null,
    })),
    collections: collections.map((k) => {
      const list = cards.filter((c) => c.collection_id === k.id);
      return {
        id: k.id,
        name: k.name,
        complete: list.length > 0 && list.every((c) => (c.quantity ?? 0) > 0),
        cards: list.map((c) => ({
          id: c.id,
          name: c.name,
          artworkRef: c.artwork_ref,
          owned: c.quantity ?? 0,
        })),
      };
    }),
  };
}

/** Pronostic gratuit : modifiable jusqu'au début du match, refusé ensuite (verrou serveur). */
export async function predict(
  db: Db,
  userId: number,
  code: string,
  matchId: number,
  pick: 'a' | 'b',
  now: Date,
) {
  const e = await findEvent(db, code);
  if (e.type !== 'esport' || e.status !== 'active') throw new ApiError(409, 'event_closed');
  const cfg = configOf(e);
  const [u] = await db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  if (now.getTime() - u!.createdAt.getTime() < cfg.economy.accountAgeDays * 86_400_000) {
    throw new ApiError(409, 'event_account_too_new', { days: cfg.economy.accountAgeDays });
  }
  await db.transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(eventMatches)
      .where(and(eq(eventMatches.id, matchId), eq(eventMatches.eventId, e.id)))
      .for('share');
    if (!m) throw new ApiError(404, 'match_not_found');
    if (m.status !== 'scheduled' || m.startsAt <= now) throw new ApiError(409, 'match_locked');
    // Comptes liés (§25.3.1) : une seule réponse par match pour le groupe. Le premier pronostic
    // fixe celui des autres comptes ; un compte qui a déjà pronostiqué change celui du groupe.
    const group = await groupIds(tx, userId);
    const { rows: picks } = await tx.execute<{ user_id: number; pick: 'a' | 'b' }>(sql`
      select user_id, pick from event_predictions
      where match_id = ${matchId} and user_id = any(${sql.param(group)}::int[])
      order by created_at, user_id
    `);
    if (!picks.some((p) => p.user_id === userId)) {
      const r = groupPick(
        picks.map((p) => p.pick),
        pick,
      );
      if (!r.ok) throw new ApiError(409, 'linked_prediction', { pick: r.pick });
    }
    const { rows: members } = await tx.execute<{ id: number }>(sql`
      select id from users where id = any(${sql.param(group)}::int[]) and banned_at is null
        and (id = ${userId} or created_at <= ${new Date(now.getTime() - cfg.economy.accountAgeDays * 86_400_000)})
    `);
    for (const { id } of members) {
      await tx
        .insert(eventPredictions)
        .values({ matchId, userId: id, pick, createdAt: now })
        .onConflictDoUpdate({
          target: [eventPredictions.matchId, eventPredictions.userId],
          set: { pick, createdAt: now },
        });
      await joinEvent(tx, e.id, id, now);
    }
  });
}

/**
 * Pack d'événement : `size` cartes d'équipe, liées au compte. Chaque carte est tirée d'abord
 * parmi celles que le joueur n'a pas encore (§18.5 anti-doublon), sinon parmi toutes.
 */
async function grantEventPack(tx: Tx, eventId: number, userId: number, size: number, now: Date) {
  const { rows } = await tx.execute<{ id: number; name: string; owned: boolean }>(sql`
    select c.id, c.name, exists (select 1 from user_event_cards u where u.event_card_id = c.id and u.user_id = ${userId}) as owned
    from event_cards c join event_collections k on k.id = c.collection_id where k.event_id = ${eventId}
  `);
  if (!rows.length) return [];
  const missing = rows.filter((r) => !r.owned);
  const got: string[] = [];
  for (let i = 0; i < size; i++) {
    // D'abord les cartes manquantes (sans remise), ensuite n'importe laquelle (doublon).
    const pool = missing.length ? missing : rows;
    const idx = randomInt(pool.length);
    const pick = pool[idx]!;
    if (pool === missing) missing.splice(idx, 1);
    got.push(pick.name);
    await tx
      .insert(userEventCards)
      .values({ userId, eventCardId: pick.id, obtainedAt: now })
      .onConflictDoUpdate({
        target: [userEventCards.userId, userEventCards.eventCardId],
        set: { quantity: sql`${userEventCards.quantity} + 1` },
      });
  }
  return got;
}

/**
 * Récompenses d'un match confirmé, pour les pronostics justes pas encore récompensés : pack
 * d'événement, XP de passe, bonus outsider (compte de 30 jours au moins, plafond par événement,
 * journal des coins). Idempotent (`rewarded_at`), appelé à la confirmation et à la correction.
 */
async function rewardMatch(db: Db, settings: Settings, e: EventRow, matchId: number, now: Date) {
  const cfg = configOf(e);
  const [m] = await db.select().from(eventMatches).where(eq(eventMatches.id, matchId));
  if (!m || !m.confirmedBy || !m.winner) return 0;
  const winners = await db
    .select({ userId: eventPredictions.userId })
    .from(eventPredictions)
    .where(
      and(
        eq(eventPredictions.matchId, matchId),
        eq(eventPredictions.pick, m.winner),
        sql`${eventPredictions.rewardedAt} is null`,
      ),
    );
  const season = await seasonContext(db, settings, now);
  let n = 0;
  for (const { userId } of winners) {
    await db.transaction(async (tx) => {
      const done = await tx
        .update(eventPredictions)
        .set({ rewardedAt: now })
        .where(
          and(
            eq(eventPredictions.matchId, matchId),
            eq(eventPredictions.userId, userId),
            sql`${eventPredictions.rewardedAt} is null`,
          ),
        )
        .returning();
      if (!done.length) return;
      const cards = await grantEventPack(tx, e.id, userId, cfg.economy.packSize, now);
      await addSeasonXp(tx, userId, season, cfg.economy.xpPerCorrect, now);
      let coins = 0;
      // Bonus outsider : au compte principal seulement pour un groupe de comptes liés.
      const ranked = isRankedAccount(await discordOf(tx, userId));
      if (ranked && m.outsider === m.winner && cfg.economy.outsiderCoins > 0) {
        const [u] = await tx
          .select({ createdAt: users.createdAt })
          .from(users)
          .where(eq(users.id, userId));
        const [p] = await tx
          .select()
          .from(eventParticipants)
          .where(and(eq(eventParticipants.eventId, e.id), eq(eventParticipants.userId, userId)))
          .for('update');
        const oldEnough = now.getTime() - u!.createdAt.getTime() >= 30 * 86_400_000;
        coins = oldEnough
          ? Math.max(
              0,
              Math.min(
                cfg.economy.outsiderCoins,
                cfg.economy.outsiderCap - (p?.outsiderCoins ?? 0),
              ),
            )
          : 0;
        if (coins > 0) {
          await tx
            .update(users)
            .set({ coins: sql`${users.coins} + ${coins}` })
            .where(eq(users.id, userId));
          await tx
            .update(eventParticipants)
            .set({ outsiderCoins: sql`${eventParticipants.outsiderCoins} + ${coins}` })
            .where(and(eq(eventParticipants.eventId, e.id), eq(eventParticipants.userId, userId)));
          await tx.insert(currencyLedger).values({
            userId,
            currency: 'coins',
            delta: coins,
            reason: 'event_outsider',
            refId: matchId,
          });
        }
      }
      await notify(
        tx,
        userId,
        'event_result',
        { event: e.name, code: e.code, match: `${m.teamA} – ${m.teamB}`, cards, coins },
        now,
      );
      n++;
    });
  }
  return n;
}

/** Résultat saisi par un admin : en attente de la confirmation d'un deuxième (rien n'est versé). */
export async function enterResult(
  db: Db,
  adminId: number,
  code: string,
  matchId: number,
  winner: 'a' | 'b',
  now: Date,
) {
  const e = await findEvent(db, code);
  const [m] = await db
    .select()
    .from(eventMatches)
    .where(and(eq(eventMatches.id, matchId), eq(eventMatches.eventId, e.id)));
  if (!m) throw new ApiError(404, 'match_not_found');
  if (m.status === 'cancelled') throw new ApiError(409, 'match_cancelled');
  if (m.confirmedBy) throw new ApiError(409, 'result_confirmed');
  if (m.startsAt > now) throw new ApiError(409, 'match_not_started');
  await db
    .update(eventMatches)
    .set({ winner, enteredBy: adminId })
    .where(eq(eventMatches.id, matchId));
  await logEvent(db, adminId, e.code, 'result_entered', { matchId, winner });
}

/** Confirmation par un autre admin : le match est joué, les récompenses partent. */
export async function confirmResult(
  db: Db,
  settings: Settings,
  adminId: number,
  code: string,
  matchId: number,
  now: Date,
) {
  const e = await findEvent(db, code);
  const confirmed = await db
    .update(eventMatches)
    .set({ confirmedBy: adminId, confirmedAt: now, status: 'played' })
    .where(
      and(
        eq(eventMatches.id, matchId),
        eq(eventMatches.eventId, e.id),
        sql`${eventMatches.winner} is not null`,
        sql`${eventMatches.confirmedBy} is null`,
        sql`${eventMatches.enteredBy} <> ${adminId}`,
      ),
    )
    .returning();
  if (!confirmed.length) {
    const [m] = await db.select().from(eventMatches).where(eq(eventMatches.id, matchId));
    if (!m || m.eventId !== e.id) throw new ApiError(404, 'match_not_found');
    if (!m.winner) throw new ApiError(409, 'result_missing');
    if (m.confirmedBy) throw new ApiError(409, 'result_confirmed');
    throw new ApiError(409, 'result_same_admin');
  }
  await logEvent(db, adminId, e.code, 'result_confirmed', {
    matchId,
    winner: confirmed[0]!.winner,
  });
  return { rewarded: await rewardMatch(db, settings, e, matchId, now) };
}

/**
 * Correction d'un résultat déjà confirmé (journalisée) : les récompenses déjà versées restent,
 * les joueurs qui avaient vu juste avec le bon résultat reçoivent ce qui leur manque.
 */
export async function correctResult(
  db: Db,
  settings: Settings,
  adminId: number,
  code: string,
  matchId: number,
  winner: 'a' | 'b',
  now: Date,
) {
  const e = await findEvent(db, code);
  const [m] = await db
    .select()
    .from(eventMatches)
    .where(and(eq(eventMatches.id, matchId), eq(eventMatches.eventId, e.id)));
  if (!m || !m.confirmedBy) throw new ApiError(404, 'match_not_found');
  await db.update(eventMatches).set({ winner }).where(eq(eventMatches.id, matchId));
  await logEvent(db, adminId, e.code, 'result_corrected', { matchId, from: m.winner, to: winner });
  return { rewarded: await rewardMatch(db, settings, e, matchId, now) };
}

/** Match reporté ou annulé : pronostics annulés (rien n'était misé), joueurs prévenus. */
export async function cancelMatch(
  db: Db,
  adminId: number,
  code: string,
  matchId: number,
  now: Date,
) {
  const e = await findEvent(db, code);
  const [m] = await db
    .update(eventMatches)
    .set({ status: 'cancelled' })
    .where(
      and(
        eq(eventMatches.id, matchId),
        eq(eventMatches.eventId, e.id),
        sql`${eventMatches.confirmedBy} is null`,
      ),
    )
    .returning();
  if (!m) throw new ApiError(409, 'result_confirmed');
  const preds = await db
    .select({ userId: eventPredictions.userId })
    .from(eventPredictions)
    .where(eq(eventPredictions.matchId, matchId));
  for (const p of preds) {
    await notify(
      db,
      p.userId,
      'event_result',
      { event: e.name, code: e.code, match: `${m.teamA} – ${m.teamB}`, cancelled: true },
      now,
    );
  }
  await db.delete(eventPredictions).where(eq(eventPredictions.matchId, matchId));
  await logEvent(db, adminId, e.code, 'match_cancelled', { matchId, predictions: preds.length });
}

/** Tableau de bord en direct (§18.10) : participants, pronostics par match, réussite, packs. */
export async function eventDashboard(db: Db, code: string) {
  const e = await findEvent(db, code);
  const { rows } = await db.execute<{
    id: number;
    phase: string;
    team_a: string;
    team_b: string;
    starts_at: Date;
    status: string;
    winner: string | null;
    entered_by: string | null;
    confirmed_by: string | null;
    a: number;
    b: number;
    rewarded: number;
  }>(sql`
    select m.id, m.phase, m.team_a, m.team_b, m.starts_at, m.status, m.winner,
      ue.username as entered_by, uc.username as confirmed_by,
      (select count(*)::int from event_predictions p where p.match_id = m.id and p.pick = 'a') as a,
      (select count(*)::int from event_predictions p where p.match_id = m.id and p.pick = 'b') as b,
      (select count(*)::int from event_predictions p where p.match_id = m.id and p.rewarded_at is not null) as rewarded
    from event_matches m left join users ue on ue.id = m.entered_by left join users uc on uc.id = m.confirmed_by
    where m.event_id = ${e.id} order by m.starts_at, m.id
  `);
  const { rows: totals } = await db.execute<{ participants: number; cards: number }>(sql`
    select (select count(*)::int from event_participants where event_id = ${e.id}) as participants,
           (select coalesce(sum(u.quantity), 0)::int from user_event_cards u join event_cards c on c.id = u.event_card_id
              join event_collections k on k.id = c.collection_id where k.event_id = ${e.id}) as cards
  `);
  const cfg = configOf(e);
  return {
    participants: totals[0]!.participants,
    cardsGiven: totals[0]!.cards,
    packsGiven: Math.round(totals[0]!.cards / Math.max(1, cfg.economy.packSize)),
    matches: rows.map((r) => {
      const correct = r.winner ? (r.winner === 'a' ? r.a : r.b) : null;
      return {
        id: r.id,
        phase: r.phase,
        teamA: r.team_a,
        teamB: r.team_b,
        startsAt: r.starts_at,
        status: r.status,
        winner: r.winner,
        enteredBy: r.entered_by,
        confirmedBy: r.confirmed_by,
        picks: { a: r.a, b: r.b },
        correctRate: correct === null || r.a + r.b === 0 ? null : correct / (r.a + r.b),
        rewarded: r.rewarded,
      };
    }),
  };
}

/**
 * Objectif collectif des événements communautaires en cours (§18.10) : chaque action compte
 * (packs ouverts, cartes révélées, duels gagnés), dans la transaction de l'action. Le joueur
 * qui contribue participe (cosmétique de participation).
 */
export async function trackCommunity(
  tx: Exec,
  userId: number,
  actions: readonly { type: string; count?: number }[],
  now: Date,
) {
  if (!actions.length) return;
  const { rows } = await tx.execute<{ id: number; metric: string }>(sql`
    select id, config -> 'goal' ->> 'metric' as metric from events
    where type = 'community' and status = 'active' and config -> 'goal' is not null
  `);
  for (const e of rows) {
    const inc = actions.reduce(
      (a, x) =>
        a +
        (e.metric === 'packs_opened' && x.type === 'pack_opened'
          ? (x.count ?? 1)
          : e.metric === 'cards_revealed' && x.type === 'card_revealed'
            ? 1
            : e.metric === 'duel_wins' && x.type === 'duel_won'
              ? 1
              : 0),
      0,
    );
    if (inc <= 0) continue;
    await tx
      .insert(eventParticipants)
      .values({ eventId: e.id, userId, joinedAt: now, contribution: inc })
      .onConflictDoUpdate({
        target: [eventParticipants.eventId, eventParticipants.userId],
        set: { contribution: sql`${eventParticipants.contribution} + ${inc}` },
      });
  }
}

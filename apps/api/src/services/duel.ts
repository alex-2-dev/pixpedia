import { trackCommunity } from './events';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  enqueueBotEvent,
  deckCards,
  decks,
  duelRatings,
  duelTurns,
  duels,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  DUEL_COST_MAX,
  TUTORIAL_BOT_CHOICES,
  TUTORIAL_PLAYER_CHOICES,
  TUTORIAL_RULES,
  TUTORIAL_DECKS,
  buildDeck,
  deckIssues,
  forfeit,
  newDuel,
  parisDayKey,
  playerView,
  rankOf,
  resolveTurn,
  seededRandom,
  randomBot,
  smartBot,
  softResetRating,
  eloDelta,
  type DuelCard,
  type DuelChoice,
  type DuelEvent,
  type DuelRules,
  type DuelState,
  type EconomyConfig,
  type Side,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { recordActivity } from './activity';
import { trackClan } from './clans';
import { seasonContext } from './season';
import { discordOf } from './linked-accounts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;
export type DuelRow = typeof duels.$inferSelect;
export type DuelMode = 'bot' | 'ranked' | 'tutorial' | 'friendly';
/** Niveau du bot d'entraînement. */
export type BotLevel = 'easy' | 'normal' | 'hard';

/**
 * Duels (spec §23.0 à §23.4, lot 4b, `FEATURE_DUEL`). Le serveur est seul juge : l'état du moteur,
 * les choix verrouillés (`pending`) et l'échéance du tour sont en base. Un tour se résout quand
 * les deux choix sont arrivés, ou à l'échéance (balayage `tickDuels`, qui survit aux
 * redémarrages). Aucun choix ni carte en main ne part vers l'adversaire avant la révélation.
 */

// ---------------------------------------------------------------------------------------------
// Cartes et decks.

/** Coût d'une carte en duel : celui de sa rareté, sauf correction de la saison. */
export function duelCost(eco: EconomyConfig, cardId: number, rarity: keyof DuelRules['costs']) {
  const cost = eco['duel.costOverrides'][String(cardId)] ?? eco['duel.rules'].costs[rarity];
  return Math.min(DUEL_COST_MAX, Math.max(1, cost));
}

/** Cartes de duel (stats figées de la carte) pour une liste d'ids. */
export async function loadDuelCards(
  db: Exec,
  eco: EconomyConfig,
  ids: number[],
): Promise<Map<number, DuelCard>> {
  if (!ids.length) return new Map();
  const { rows } = await db.execute<{
    id: number;
    rarity: DuelCard['rarity'];
    family: DuelCard['family'];
    atk: number;
    def: number;
    hp: number;
    spd: number;
  }>(sql`
    select id, rarity, family, atk, def, hp, spd from cards
    where id = any(${sql.param(ids)}::int[])
  `);
  return new Map(
    rows.map((r) => [
      r.id,
      {
        cardId: r.id,
        rarity: r.rarity,
        family: r.family,
        atk: r.atk,
        def: r.def,
        hp: r.hp,
        spd: r.spd,
        cost: duelCost(eco, r.id, r.rarity),
      },
    ]),
  );
}

/**
 * Valide un deck d'un joueur : règles du deck (§23.0) et cartes de sa collection classique, en
 * autant d'exemplaires qu'il en met (une version Saison est un autre album, §26.3).
 */
export async function validateDeck(
  db: Exec,
  eco: EconomyConfig,
  userId: number,
  entries: { cardId: number; count: number }[],
): Promise<{ cards: DuelCard[]; issues: string[] }> {
  const ids = [...new Set(entries.map((e) => e.cardId))];
  const byId = await loadDuelCards(db, eco, ids);
  const { rows: owned } = await db.execute<{ card_id: number; n: number }>(sql`
    select card_id, sum(quantity)::int as n from user_cards
    where user_id = ${userId} and season_id is null and card_id = any(${sql.param(ids)}::int[])
    group by card_id
  `);
  const have = new Map(owned.map((o) => [o.card_id, o.n]));
  const issues: string[] = [];
  const cards: DuelCard[] = [];
  for (const e of entries) {
    const c = byId.get(e.cardId);
    if (!c) {
      issues.push(`carte ${e.cardId} inconnue`);
      continue;
    }
    if ((have.get(e.cardId) ?? 0) < e.count) issues.push(`carte ${e.cardId} pas assez possédée`);
    for (let i = 0; i < e.count; i++) cards.push(c);
  }
  return { cards, issues: [...issues, ...deckIssues(cards, eco['duel.rules'])] };
}

export async function deckEntries(db: Exec, userId: number, deckId: number) {
  const [deck] = await db
    .select()
    .from(decks)
    .where(and(eq(decks.id, deckId), eq(decks.userId, userId)));
  if (!deck) throw new ApiError(404, 'deck_not_found');
  const rows = await db.select().from(deckCards).where(eq(deckCards.deckId, deckId));
  return { deck, entries: rows.map((r) => ({ cardId: r.cardId, count: r.count })) };
}

/** Deck d'un bot : au hasard dans les jeux connus, réglementaire. */
async function botDeck(db: Exec, eco: EconomyConfig, rng: () => number): Promise<DuelCard[]> {
  const { rows } = await db.execute<{ id: number }>(sql`
    select c.id from cards c join games g on g.id = c.game_id
    where c.series_id = (select id from series order by id desc limit 1)
      and g.status = 'eligible' and g.is_known and g.edition_parent_id is null
      and coalesce(g.game_type, 0) not in (1, 2, 4)
    order by random() limit 400
  `);
  const pool = [
    ...(
      await loadDuelCards(
        db,
        eco,
        rows.map((r) => r.id),
      )
    ).values(),
  ];
  if (pool.length < eco['duel.rules'].deckSize) throw new ApiError(503, 'bot_deck_unavailable');
  return buildDeck(pool, eco['duel.rules'], rng);
}

// ---------------------------------------------------------------------------------------------
// Départ d'un duel.

function seedOf(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

/** Échéance d'un tour : temps de pose, plus l'animation du résultat après le 1er tour. */
function deadline(rules: DuelRules, now: Date, afterResult: boolean): Date {
  return new Date(
    now.getTime() + (rules.poseSeconds + (afterResult ? rules.resultSeconds : 0)) * 1000,
  );
}

export async function createDuel(
  db: Db,
  settings: Settings,
  opts: {
    mode: DuelMode;
    p0: number;
    p1?: number | null;
    deckIds: [number | null, number | null];
    bot?: BotLevel;
  },
  now: Date,
): Promise<DuelRow> {
  const eco = await settings.economy(null);
  const rules = eco['duel.rules'];
  const ctx = await seasonContext(db, settings, now);
  const rng = seededRandom(seedOf());
  let deckList: [DuelCard[], DuelCard[]];
  if (opts.mode === 'tutorial') {
    deckList = [TUTORIAL_DECKS.player, TUTORIAL_DECKS.bot];
  } else {
    const mine = await deckEntries(db, opts.p0, opts.deckIds[0]!);
    const v0 = await validateDeck(db, eco, opts.p0, mine.entries);
    if (v0.issues.length) throw new ApiError(409, 'deck_invalid', { issues: v0.issues });
    let other: DuelCard[];
    if (opts.p1) {
      const theirs = await deckEntries(db, opts.p1, opts.deckIds[1]!);
      const v1 = await validateDeck(db, eco, opts.p1, theirs.entries);
      if (v1.issues.length) throw new ApiError(409, 'deck_invalid', { issues: v1.issues });
      other = v1.cards;
    } else {
      other = await botDeck(db, eco, rng);
    }
    deckList = [v0.cards, other];
  }
  // Tutoriel : decks dans l'ordre du scénario, sans mélange ni minuteur.
  const state =
    opts.mode === 'tutorial'
      ? newDuel(deckList, TUTORIAL_RULES, () => 0.999_999)
      : newDuel(deckList, rules, rng);
  const [row] = await db
    .insert(duels)
    .values({
      mode: opts.mode,
      p0: opts.p0,
      p1: opts.p1 ?? null,
      bot: opts.p1 ? null : opts.mode === 'tutorial' ? 'tutorial' : (opts.bot ?? 'normal'),
      decks: deckList,
      state,
      turnDeadline: opts.mode === 'tutorial' ? null : deadline(rules, now, false),
      seen: { 0: now.toISOString(), ...(opts.p1 ? { 1: now.toISOString() } : {}) },
      seasonId: ctx?.season.id ?? null,
      createdAt: now,
    })
    .returning();
  return row!;
}

// ---------------------------------------------------------------------------------------------
// Matchmaking du classé (file en mémoire : un seul processus d'API).

interface Waiting {
  userId: number;
  deckId: number;
  since: number;
  rating: number;
  /** Dernière relance de la recherche : au-delà de 10 s, la page est fermée. */
  lastSeen: number;
}
const queue = new Map<number, Waiting>();
const ALIVE_MS = 10_000;
/** Duel trouvé pour un joueur qui attendait (lu par `GET /duels/queue`). */
const matched = new Map<number, number>();

/**
 * Cote de départ d'une saison : retour partiel depuis la dernière saison jouée (§23.3), sinon
 * la cote de départ.
 */
async function initialRating(
  db: Exec,
  userId: number,
  seasonKey: number,
  ranking: EconomyConfig['duel.ranking'],
): Promise<number> {
  const [previous] = await db
    .select({ rating: duelRatings.rating })
    .from(duelRatings)
    .where(and(eq(duelRatings.userId, userId), sql`${duelRatings.seasonKey} <> ${seasonKey}`))
    .orderBy(desc(duelRatings.updatedAt))
    .limit(1);
  return softResetRating(previous?.rating ?? null, ranking.start, ranking.softReset);
}

/** Duels classés joués sur toute la carrière : le placement ne se fait qu'une fois. */
async function careerGames(db: Exec, userId: number): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(sql`
    select coalesce(sum(games), 0)::int as n from duel_ratings where user_id = ${userId}
  `);
  return rows[0]!.n;
}

/** Cotation du joueur pour la saison du jeu en cours (0 hors saison). */
export async function ratingOf(db: Exec, settings: Settings, userId: number, now: Date) {
  const ctx = await seasonContext(db, settings, now);
  const seasonKey = ctx?.season.id ?? 0;
  const [row] = await db
    .select()
    .from(duelRatings)
    .where(and(eq(duelRatings.userId, userId), eq(duelRatings.seasonKey, seasonKey)));
  const eco = await settings.economy(null);
  const start = row ? row.rating : await initialRating(db, userId, seasonKey, eco['duel.ranking']);
  return {
    seasonKey,
    career: await careerGames(db, userId),
    rating: start,
    games: row?.games ?? 0,
    wins: row?.wins ?? 0,
    losses: row?.losses ?? 0,
    draws: row?.draws ?? 0,
    peak: row?.peak ?? start,
  };
}

/**
 * Entrée dans la file du classé. Pendant le placement (5 premiers classés de la carrière), un
 * bot ; ensuite, un vrai joueur de cotation proche, sans bot imposé : si personne n'est là, le
 * joueur choisit d'attendre ou de s'entraîner contre un bot (§23.0, décision du 16/10).
 */
export async function joinRanked(
  db: Db,
  settings: Settings,
  userId: number,
  deckId: number,
  now: Date,
): Promise<{ duelId: number | null; searching?: number; waitedSeconds?: number }> {
  const eco = await settings.economy(null);
  const existing = matched.get(userId);
  if (existing) {
    matched.delete(userId);
    return { duelId: existing };
  }
  await deckEntries(db, userId, deckId);
  const me = await ratingOf(db, settings, userId, now);
  if (me.career < eco['duel.ranking'].placementBotGames) {
    queue.delete(userId);
    const d = await createDuel(
      db,
      settings,
      { mode: 'ranked', p0: userId, deckIds: [deckId, null] },
      now,
    );
    return { duelId: d.id };
  }
  // Adversaire le plus proche en cotation, déjà dans la file.
  for (const w of queue.values()) if (now.getTime() - w.lastSeen > ALIVE_MS) queue.delete(w.userId);
  const others = [...queue.values()]
    .filter((w) => w.userId !== userId)
    .sort((a, b) => Math.abs(a.rating - me.rating) - Math.abs(b.rating - me.rating));
  const opponent = others[0];
  if (opponent) {
    queue.delete(opponent.userId);
    queue.delete(userId);
    const d = await createDuel(
      db,
      settings,
      { mode: 'ranked', p0: opponent.userId, p1: userId, deckIds: [opponent.deckId, deckId] },
      now,
    );
    matched.set(opponent.userId, d.id);
    return { duelId: d.id };
  }
  // Pas d'adversaire : on attend (le joueur peut jouer contre un bot en attendant, à part).
  const waiting = queue.get(userId);
  queue.set(userId, {
    userId,
    deckId,
    since: waiting?.since ?? now.getTime(),
    rating: me.rating,
    lastSeen: now.getTime(),
  });
  return {
    duelId: null,
    searching: queue.size,
    waitedSeconds: Math.floor((now.getTime() - (waiting?.since ?? now.getTime())) / 1000),
  };
}

export function leaveQueue(userId: number): void {
  queue.delete(userId);
}

/** Pour les tests : file et appariements vidés. */
export function resetQueue(): void {
  queue.clear();
  matched.clear();
}

// ---------------------------------------------------------------------------------------------
// Tours.

/** Côté du joueur dans le duel (`null` s'il n'y joue pas). */
export function sideOf(duel: DuelRow, userId: number): Side | null {
  if (duel.p0 === userId) return 0;
  if (duel.p1 === userId) return 1;
  return null;
}

type Pending = Partial<Record<'0' | '1', DuelChoice>>;

/** Choix du bot pour ce tour (il ne voit que ce qu'un joueur voit). */
function botChoice(duel: DuelRow, state: DuelState, rules: DuelRules): DuelChoice {
  if (duel.bot === 'tutorial') {
    return TUTORIAL_BOT_CHOICES[state.turn - 1] ?? { position: 'defense' };
  }
  const rng = seededRandom(Number(duel.id) * 1000 + state.turn);
  // Facile : un coup sur deux au hasard ; Difficile : presque jamais de bluff raté.
  if (duel.bot === 'easy') {
    return rng() < 0.5 ? randomBot(state, 1, rules, rng) : smartBot(0.3)(state, 1, rules, rng);
  }
  return smartBot(duel.bot === 'hard' ? 0.03 : 0.15)(state, 1, rules, rng);
}

/**
 * Verrouille le choix d'un joueur pour le tour en cours (une seule fois par tour), puis résout
 * le tour si l'autre choix est là (ou si l'adversaire est un bot).
 */
export async function submitChoice(
  db: Db,
  settings: Settings,
  duelId: number,
  userId: number,
  choice: DuelChoice,
  now: Date,
  turn: number,
): Promise<{ resolved: boolean }> {
  return db.transaction(async (tx) => {
    const duel = await lockDuel(tx, duelId);
    const side = sideOf(duel, userId);
    if (side === null) throw new ApiError(404, 'duel_not_found');
    if (duel.status !== 'active') throw new ApiError(409, 'duel_over');
    const state = duel.state as DuelState;
    if (turn !== state.turn) throw new ApiError(409, 'stale_turn');
    const pending = { ...(duel.pending as Pending) };
    if (pending[String(side) as '0' | '1']) throw new ApiError(409, 'choice_locked');
    // Tutoriel : le scénario est toujours le même, seul le choix attendu compte.
    pending[String(side) as '0' | '1'] =
      duel.mode === 'tutorial' ? (TUTORIAL_PLAYER_CHOICES[state.turn - 1] ?? choice) : choice;
    const seen = { ...(duel.seen as Record<string, string>), [side]: now.toISOString() };
    await tx.update(duels).set({ pending, seen }).where(eq(duels.id, duel.id));
    const ready = duel.p1 === null || (pending['0'] && pending['1']);
    if (!ready) return { resolved: false };
    await resolve(tx, settings, { ...duel, pending, seen }, now);
    return { resolved: true };
  });
}

async function lockDuel(tx: Tx, duelId: number): Promise<DuelRow> {
  const [duel] = await tx.select().from(duels).where(eq(duels.id, duelId)).for('update');
  if (!duel) throw new ApiError(404, 'duel_not_found');
  return duel;
}

/**
 * Résout le tour en cours avec les choix reçus (choix par défaut pour un joueur absent), écrit le
 * replay, puis ouvre le tour suivant ou termine le duel (classement, récompenses).
 */
async function resolve(tx: Tx, settings: Settings, duel: DuelRow, now: Date): Promise<DuelEvent[]> {
  const eco = await settings.economy(null);
  const rules = eco['duel.rules'];
  const state = duel.state as DuelState;
  const pending = duel.pending as Pending;
  const choices: [DuelChoice | null, DuelChoice | null] = [
    pending['0'] ?? null,
    duel.p1 === null ? botChoice(duel, state, rules) : (pending['1'] ?? null),
  ];
  // Déconnexion : un joueur absent depuis `disconnectSeconds` perd.
  const seen = duel.seen as Record<string, string>;
  const gone = ([0, 1] as const).filter(
    (s) =>
      (s === 0 || duel.p1 !== null) &&
      !pending[String(s) as '0' | '1'] &&
      now.getTime() - Date.parse(seen[s] ?? duel.createdAt.toISOString()) >
        rules.disconnectSeconds * 1000,
  );
  const result =
    gone.length === 1 && duel.mode !== 'tutorial'
      ? forfeit(state, gone[0]!)
      : resolveTurn(state, choices, duel.mode === 'tutorial' ? TUTORIAL_RULES : rules);
  await tx
    .insert(duelTurns)
    .values({ duelId: duel.id, turn: state.turn, choices, events: result.events, createdAt: now })
    .onConflictDoNothing();
  const over = result.state.over;
  await tx
    .update(duels)
    .set({
      state: result.state,
      pending: {},
      turnDeadline: over || duel.mode === 'tutorial' ? null : deadline(rules, now, true),
      ...(over ? { status: 'over', winner: over.winner, reason: over.reason, endedAt: now } : {}),
    })
    .where(eq(duels.id, duel.id));
  if (over)
    await finishDuel(tx, settings, { ...duel, state: result.state, winner: over.winner }, now);
  return result.events;
}

/** Abandon : l'adversaire gagne tout de suite. */
export async function forfeitDuel(
  db: Db,
  settings: Settings,
  duelId: number,
  userId: number,
  now: Date,
) {
  await db.transaction(async (tx) => {
    const duel = await lockDuel(tx, duelId);
    const side = sideOf(duel, userId);
    if (side === null) throw new ApiError(404, 'duel_not_found');
    if (duel.status !== 'active') return;
    const state = duel.state as DuelState;
    const result = forfeit(state, side);
    const over = result.state.over!;
    await tx
      .insert(duelTurns)
      .values({
        duelId: duel.id,
        turn: state.turn,
        choices: [],
        events: result.events,
        createdAt: now,
      })
      .onConflictDoNothing();
    await tx
      .update(duels)
      .set({
        state: result.state,
        pending: {},
        turnDeadline: null,
        status: 'over',
        winner: over.winner,
        reason: over.reason,
        endedAt: now,
      })
      .where(eq(duels.id, duel.id));
    await finishDuel(tx, settings, { ...duel, state: result.state, winner: over.winner }, now);
  });
}

/** Balayage : tours arrivés à échéance (choix par défaut). Lancé chaque seconde par l'API. */
export async function tickDuels(db: Db, settings: Settings, now: Date): Promise<number[]> {
  const due = await db
    .select({ id: duels.id })
    .from(duels)
    .where(and(eq(duels.status, 'active'), sql`${duels.turnDeadline} <= ${now}`));
  const done: number[] = [];
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const duel = await lockDuel(tx, id);
      if (duel.status !== 'active' || !duel.turnDeadline || duel.turnDeadline > now) return;
      await resolve(tx, settings, duel, now);
      done.push(id);
    });
  }
  return done;
}

/** Marque un joueur présent (vue de la partie, WebSocket). */
export async function touchDuel(db: Db, duel: DuelRow, side: Side, now: Date) {
  await db
    .update(duels)
    .set({ seen: sql`${duels.seen} || ${JSON.stringify({ [side]: now.toISOString() })}::jsonb` })
    .where(eq(duels.id, duel.id));
}

// ---------------------------------------------------------------------------------------------
// Fin : classement et récompenses.

async function finishDuel(
  tx: Tx,
  settings: Settings,
  duel: DuelRow & { winner: Side | null },
  now: Date,
): Promise<void> {
  const eco = await settings.economy(null);
  if (duel.mode === 'tutorial') {
    // Tutoriel terminé une première fois (victoire) : 1 pack de combat, une seule fois.
    if (duel.winner === 0) {
      const done = await tx
        .update(users)
        .set({ tutorialDuelDoneAt: now, combatPacks: sql`${users.combatPacks} + 1` })
        .where(and(eq(users.id, duel.p0), sql`${users.tutorialDuelDoneAt} is null`))
        .returning({ id: users.id });
      if (done.length) await tx.update(duels).set({ rewarded: true }).where(eq(duels.id, duel.id));
    }
    return;
  }
  if (duel.mode !== 'ranked') return;
  const seasonKey = duel.seasonId ?? 0;
  const ranking = eco['duel.ranking'];
  const players = [duel.p0, duel.p1].filter((p): p is number => p !== null);
  const ratings = new Map<number, number>();
  const peaks = new Map<number, number>();
  for (const p of players) {
    const start = await initialRating(tx, p, seasonKey, ranking);
    await tx
      .insert(duelRatings)
      .values({ userId: p, seasonKey, rating: start, peak: start })
      .onConflictDoNothing();
    const [r] = await tx
      .select()
      .from(duelRatings)
      .where(and(eq(duelRatings.userId, p), eq(duelRatings.seasonKey, seasonKey)))
      .for('update');
    ratings.set(p, r!.rating);
    peaks.set(p, r!.peak);
  }
  // Contre un bot : la cotation ne bouge que pendant le placement (bot coté au départ).
  const placement = async (p: number) => (await careerGames(tx, p)) < ranking.placementBotGames;
  const score = (side: Side) => (duel.winner === null ? 0.5 : duel.winner === side ? 1 : 0);
  const delta: Record<string, number> = {};
  if (duel.p1 !== null) {
    const [r0, r1] = [ratings.get(duel.p0)!, ratings.get(duel.p1)!];
    delta[duel.p0] = eloDelta(r0, r1, score(0), ranking.k);
    delta[duel.p1] = eloDelta(r1, r0, score(1), ranking.k);
  } else if (await placement(duel.p0)) {
    delta[duel.p0] = eloDelta(ratings.get(duel.p0)!, ranking.start, score(0), ranking.k * 2);
  } else {
    delta[duel.p0] = 0;
  }
  for (const p of players) {
    const side: Side = p === duel.p0 ? 0 : 1;
    const s = score(side);
    const d = delta[p] ?? 0;
    await tx
      .update(duelRatings)
      .set({
        rating: sql`${duelRatings.rating} + ${d}`,
        peak: sql`greatest(${duelRatings.peak}, ${duelRatings.rating} + ${d})`,
        games: sql`${duelRatings.games} + 1`,
        wins: sql`${duelRatings.wins} + ${s === 1 ? 1 : 0}`,
        losses: sql`${duelRatings.losses} + ${s === 0 ? 1 : 0}`,
        draws: sql`${duelRatings.draws} + ${s === 0.5 ? 1 : 0}`,
        updatedAt: now,
      })
      .where(and(eq(duelRatings.userId, p), eq(duelRatings.seasonKey, seasonKey)));
  }
  await tx.update(duels).set({ ratingDelta: delta }).where(eq(duels.id, duel.id));
  // Fil d'activité : nouveau meilleur rang de la saison.
  for (const p of players) {
    const before = rankOf(peaks.get(p)!, ranking.ranks);
    const after = rankOf(Math.max(peaks.get(p)!, ratings.get(p)! + (delta[p] ?? 0)), ranking.ranks);
    if (after.key !== before.key) {
      await recordActivity(tx, p, 'duel_rank', { rank: after.key, label: after.label }, now);
    }
  }
  // Rôle de duel sur Discord : le bot recalcule les rôles quand le rang actuel change.
  for (const p of players) {
    const from = rankOf(ratings.get(p)!, ranking.ranks);
    const to = rankOf(ratings.get(p)! + (delta[p] ?? 0), ranking.ranks);
    if (from.key !== to.key && (await discordOf(tx, p))) {
      await enqueueBotEvent(tx, 'rank_changed', { userId: p, from: from.key, to: to.key }, now);
    }
  }

  // Pack de combat pour le vainqueur (humain) : 3 par jour, 2 fois le même adversaire (§23.4).
  if (duel.winner === null) return;
  const winner = duel.winner === 0 ? duel.p0 : duel.p1;
  if (winner === null) return;
  // Objectif de clan « duels classés gagnés ».
  const clansCfg = (await settings.flags()).FEATURE_COMMUNITY ? eco.clans : null;
  await trackClan(tx, clansCfg, winner, [{ type: 'duel_won' }], now);
  if ((await settings.flags()).FEATURE_EVENTS) {
    await trackCommunity(tx, winner, [{ type: 'duel_won' }], now);
  }
  const loser = duel.winner === 0 ? duel.p1 : duel.p0;
  // Victoires déjà récompensées aujourd'hui (jour de Paris), et contre ce même adversaire.
  const { rows } = await tx.execute<{ today: number; same: number }>(sql`
    select count(*)::int as today,
           count(*) filter (where ${loser === null ? sql`false` : sql`p0 = ${loser} or p1 = ${loser}`})::int as same
    from duels d
    where d.rewarded and d.mode = 'ranked' and d.id <> ${duel.id}
      and ((d.winner = 0 and d.p0 = ${winner}) or (d.winner = 1 and d.p1 = ${winner}))
      and to_char(d.ended_at at time zone 'Europe/Paris', 'YYYY-MM-DD') = ${parisDayKey(now)}
  `);
  const { today, same } = rows[0]!;
  if (today >= eco.combatPack.dailyRewards) return;
  if (loser !== null && same >= eco.combatPack.sameOpponentDaily) return;
  await tx
    .update(users)
    .set({ combatPacks: sql`${users.combatPacks} + 1` })
    .where(eq(users.id, winner));
  await tx.update(duels).set({ rewarded: true }).where(eq(duels.id, duel.id));
}

// ---------------------------------------------------------------------------------------------
// Vues.

/** Vue d'un duel pour un joueur : son côté, ce qui est public de l'autre, l'échéance. */
export async function duelView(db: Exec, duel: DuelRow, userId: number) {
  const side = sideOf(duel, userId);
  if (side === null) throw new ApiError(404, 'duel_not_found');
  const state = duel.state as DuelState;
  const pending = duel.pending as Pending;
  const opponentId = side === 0 ? duel.p1 : duel.p0;
  const [opponent] = opponentId
    ? await db.select({ username: users.username }).from(users).where(eq(users.id, opponentId))
    : [];
  const [last] = await db
    .select({ turn: duelTurns.turn, events: duelTurns.events })
    .from(duelTurns)
    .where(eq(duelTurns.duelId, duel.id))
    .orderBy(desc(duelTurns.turn))
    .limit(1);
  return {
    id: duel.id,
    mode: duel.mode,
    side,
    status: duel.status,
    opponent: opponent?.username ?? null,
    bot: duel.bot,
    deadline: duel.turnDeadline,
    myChoiceLocked: !!pending[String(side) as '0' | '1'],
    opponentLocked: !!pending[String(side === 0 ? 1 : 0) as '0' | '1'],
    view: playerView(state, side),
    last: last ? { turn: last.turn, events: last.events as DuelEvent[] } : null,
    winner: duel.winner,
    reason: duel.reason,
    ratingDelta: (duel.ratingDelta as Record<string, number> | null)?.[userId] ?? null,
    rewarded: duel.rewarded && (duel.winner === side || duel.mode === 'tutorial'),
  };
}

/** Résumé de l'écran Combat : decks, cotation et rang, packs, tutoriel, duel en cours. */
export async function duelHub(db: Db, settings: Settings, userId: number, now: Date) {
  const eco = await settings.economy(null);
  const rating = await ratingOf(db, settings, userId, now);
  const [user] = await db
    .select({
      combatPacks: users.combatPacks,
      tutorialDoneAt: users.tutorialDuelDoneAt,
      tutorialStep: users.tutorialDuelStep,
    })
    .from(users)
    .where(eq(users.id, userId));
  const myDecks = await db
    .select({ id: decks.id, name: decks.name, updatedAt: decks.updatedAt })
    .from(decks)
    .where(eq(decks.userId, userId))
    .orderBy(desc(decks.updatedAt));
  const [active] = await db
    .select({ id: duels.id, mode: duels.mode })
    .from(duels)
    .where(
      and(eq(duels.status, 'active'), sql`(${duels.p0} = ${userId} or ${duels.p1} = ${userId})`),
    )
    .orderBy(desc(duels.createdAt))
    .limit(1);
  const { rows: games } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from duels where (p0 = ${userId} or p1 = ${userId}) and status = 'over'
      and mode <> 'tutorial'
  `);
  const { rows: packType } = await db.execute<{ id: number }>(
    sql`select id from pack_types where code = 'combat'`,
  );
  return {
    combatPackTypeId: packType[0]?.id ?? null,
    rating: rating.rating,
    rank: rankOf(rating.rating, eco['duel.ranking'].ranks),
    games: rating.games,
    wins: rating.wins,
    placementLeft: Math.max(0, eco['duel.ranking'].placementBotGames - rating.career),
    combatPacks: user?.combatPacks ?? 0,
    tutorial: { done: !!user?.tutorialDoneAt, step: user?.tutorialStep ?? 0 },
    tips: games[0]!.n < eco['duel.ranking'].tipsGames,
    decks: myDecks,
    active: active ?? null,
    rules: eco['duel.rules'],
  };
}

/** Classement de la saison : les 100 meilleurs et le rang du joueur. */
export async function duelLeaderboard(db: Db, settings: Settings, userId: number, now: Date) {
  const eco = await settings.economy(null);
  const me = await ratingOf(db, settings, userId, now);
  const top = await db
    .select({
      userId: duelRatings.userId,
      username: users.username,
      rating: duelRatings.rating,
      games: duelRatings.games,
      wins: duelRatings.wins,
    })
    .from(duelRatings)
    .innerJoin(users, eq(users.id, duelRatings.userId))
    .where(
      and(
        eq(duelRatings.seasonKey, me.seasonKey),
        sql`${duelRatings.games} >= ${eco['duel.ranking'].placementBotGames}`,
      ),
    )
    .orderBy(desc(duelRatings.rating))
    .limit(100);
  return {
    entries: top.map((t, i) => ({
      rank: i + 1,
      username: t.username,
      rating: t.rating,
      tier: rankOf(t.rating, eco['duel.ranking'].ranks),
      games: t.games,
      wins: t.wins,
      me: t.userId === userId,
    })),
  };
}

/** Cartes de la collection classique du joueur, avec leur coût de duel (constructeur de deck). */
export async function duelCollection(db: Db, settings: Settings, userId: number) {
  const eco = await settings.economy(null);
  const { rows } = await db.execute<{ card_id: number; quantity: number }>(sql`
    select card_id, sum(quantity)::int as quantity from user_cards
    where user_id = ${userId} and season_id is null group by card_id
  `);
  const byId = await loadDuelCards(
    db,
    eco,
    rows.map((r) => r.card_id),
  );
  return rows.flatMap((r) => {
    const c = byId.get(r.card_id);
    return c ? [{ ...c, quantity: r.quantity }] : [];
  });
}

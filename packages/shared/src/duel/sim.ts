import { FAMILY_BEATS, FAMILY_KEYS, type Family } from '../constants';
import { duelBot, stubbornBot, type DuelBot } from './bots';
import {
  DUEL_COST_MAX,
  newDuel,
  POSITIONS,
  resolveTurn,
  type DuelCard,
  type DuelRules,
  type Position,
  type Side,
} from './engine';

/**
 * Simulation d'équilibrage du duel (§23.0, « avant la mise en ligne ») : des milliers de duels
 * entre bots, sur les vraies cartes. Cibles : aucune famille au-dessus de 53 % de victoires,
 * avantage de la VIT raisonnable, durée moyenne entre 2 et 4 minutes.
 */

/**
 * Deck réglementaire au hasard : 15 cartes, budget de coût, 2 exemplaires au plus. `family` :
 * deck à thème (environ `familyShare` de ses cartes dans cette famille), pour mesurer les familles.
 */
export function buildDeck(
  pool: readonly DuelCard[],
  rules: DuelRules,
  rng: () => number,
  opts: { family?: Family; familyShare?: number } = {},
): DuelCard[] {
  const themed = opts.family ? pool.filter((c) => c.family === opts.family) : [];
  const minCost = Math.min(...pool.map((c) => c.cost));
  const deck: DuelCard[] = [];
  const copies = new Map<number, number>();
  let budget = rules.deckBudget;
  for (let guard = 0; deck.length < rules.deckSize && guard < 10_000; guard++) {
    const from = themed.length && rng() < (opts.familyShare ?? 0.66) ? themed : pool;
    const c = from[Math.floor(rng() * from.length)]!;
    const slotsAfter = rules.deckSize - deck.length - 1;
    if (c.cost > budget - slotsAfter * minCost) continue;
    if ((copies.get(c.cardId) ?? 0) >= rules.maxCopies) continue;
    deck.push(c);
    copies.set(c.cardId, (copies.get(c.cardId) ?? 0) + 1);
    budget -= c.cost;
  }
  return deck;
}

export interface DuelGameResult {
  winner: Side | null;
  turns: number;
  reason: string;
  /** Postures jouées par chaque côté, et relèves. */
  positions: [Record<Position, number>, Record<Position, number>];
  retreats: [number, number];
}

/** Un duel complet entre deux bots. */
export function playDuel(
  decks: [DuelCard[], DuelCard[]],
  bots: [DuelBot, DuelBot],
  rules: DuelRules,
  rng: () => number,
): DuelGameResult {
  let state = newDuel(decks, rules, rng);
  const zero = () => ({ attack: 0, parry: 0, charge: 0 });
  const positions: DuelGameResult['positions'] = [zero(), zero()];
  const retreats: [number, number] = [0, 0];
  while (!state.over) {
    const choices = [bots[0](state, 0, rules, rng), bots[1](state, 1, rules, rng)] as const;
    const r = resolveTurn(state, [choices[0], choices[1]], rules);
    for (const e of r.events) {
      if (e.type === 'position') positions[e.side][e.position]++;
      if (e.type === 'retreat') retreats[e.side]++;
    }
    state = r.state;
  }
  return {
    winner: state.over.winner,
    turns: state.turn,
    reason: state.over.reason,
    positions,
    retreats,
  };
}

export interface DuelSimSummary {
  games: number;
  draws: number;
  /** Victoires du joueur 0 sur les duels décidés (pose simultanée : doit rester vers 50 %). */
  side0WinRate: number;
  turns: { mean: number; p10: number; p50: number; p90: number };
  /** Durée estimée (s) : tours × (temps de pose moyen + animation du résultat). */
  durationSeconds: { fast: number; typical: number; slow: number };
  reasons: Record<string, number>;
  families: Record<Family, { games: number; winRate: number }>;
  /** Victoires du deck le plus rapide (VIT moyenne), sur les duels décidés. */
  fasterDeckWinRate: number;
  /** Cartes au-delà du seuil (55 % de victoires sur `minGames` duels au moins). */
  overpowered: { cardId: number; games: number; winRate: number }[];
}

export function simulateDuels(opts: {
  pool: readonly DuelCard[];
  rules: DuelRules;
  games: number;
  rng: () => number;
  bots?: [DuelBot, DuelBot];
  minGamesPerCard?: number;
}): DuelSimSummary {
  const { pool, rules, games, rng } = opts;
  const bots = opts.bots ?? [duelBot('hard'), duelBot('hard')];
  const fam = Object.fromEntries(FAMILY_KEYS.map((f) => [f, { games: 0, wins: 0 }])) as Record<
    Family,
    { games: number; wins: number }
  >;
  const cards = new Map<number, { games: number; wins: number }>();
  const turns: number[] = [];
  const reasons: Record<string, number> = {};
  let draws = 0;
  let side0 = 0;
  let decided = 0;
  let fasterWins = 0;
  let fasterGames = 0;
  for (let g = 0; g < games; g++) {
    const families: [Family, Family] = [
      FAMILY_KEYS[Math.floor(rng() * FAMILY_KEYS.length)]!,
      FAMILY_KEYS[Math.floor(rng() * FAMILY_KEYS.length)]!,
    ];
    const decks = families.map((family) => buildDeck(pool, rules, rng, { family })) as [
      DuelCard[],
      DuelCard[],
    ];
    const r = playDuel(decks, bots, rules, rng);
    turns.push(r.turns);
    reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
    if (r.winner === null) {
      draws++;
      continue;
    }
    decided++;
    if (r.winner === 0) side0++;
    for (const side of [0, 1] as const) {
      const won = r.winner === side;
      // Familles : seulement les duels entre deux familles différentes.
      if (families[0] !== families[1]) {
        fam[families[side]].games++;
        if (won) fam[families[side]].wins++;
      }
      for (const id of new Set(decks[side].map((c) => c.cardId))) {
        const s = cards.get(id) ?? { games: 0, wins: 0 };
        s.games++;
        if (won) s.wins++;
        cards.set(id, s);
      }
    }
    const spd = decks.map((d) => d.reduce((a, c) => a + c.spd, 0) / d.length);
    if (spd[0] !== spd[1]) {
      fasterGames++;
      if ((spd[0]! > spd[1]! ? 0 : 1) === r.winner) fasterWins++;
    }
  }
  const sorted = [...turns].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const mean = turns.reduce((a, b) => a + b, 0) / Math.max(1, turns.length);
  const per = (pose: number) => Math.round(mean * (pose + rules.resultSeconds));
  const minGames = opts.minGamesPerCard ?? 500;
  return {
    games,
    draws,
    side0WinRate: decided ? side0 / decided : 0,
    turns: { mean, p10: q(0.1), p50: q(0.5), p90: q(0.9) },
    // Pose : 3 s (joueur rapide), 6 s (typique), 10 s (temps plein).
    durationSeconds: { fast: per(3), typical: per(6), slow: per(rules.poseSeconds) },
    reasons,
    families: Object.fromEntries(
      FAMILY_KEYS.map((f) => [
        f,
        { games: fam[f].games, winRate: fam[f].games ? fam[f].wins / fam[f].games : 0 },
      ]),
    ) as DuelSimSummary['families'],
    fasterDeckWinRate: fasterGames ? fasterWins / fasterGames : 0,
    overpowered: [...cards]
      .filter(([, s]) => s.games >= minGames && s.wins / s.games > 0.55)
      .map(([cardId, s]) => ({ cardId, games: s.games, winRate: s.wins / s.games }))
      .sort((a, b) => b.winRate - a.winRate),
  };
}

/** Force d'une carte en duel (même pondération que le bot « joueur moyen »). */
export const cardPower = (c: DuelCard) => c.atk + c.hp + c.def / 2 + c.spd / 3;

/**
 * Corrections de coût (§23.1 : on équilibre par le coût, jamais par les stats) : dans chaque
 * rareté, les cartes au-dessus du centile `percentile` de force coûtent 1 de plus (`duel.costOverrides`),
 * sans jamais dépasser `DUEL_COST_MAX` (6).
 */
export function suggestCostOverrides(
  cards: readonly DuelCard[],
  percentile: number,
  maxCost = DUEL_COST_MAX,
): Record<string, number> {
  const out: Record<string, number> = {};
  const byRarity = new Map<string, DuelCard[]>();
  for (const c of cards) byRarity.set(c.rarity, [...(byRarity.get(c.rarity) ?? []), c]);
  for (const list of byRarity.values()) {
    const sorted = list.map(cardPower).sort((a, b) => a - b);
    const cut = sorted[Math.min(sorted.length - 1, Math.floor(percentile * sorted.length))]!;
    for (const c of list) {
      // Jamais au-delà du coût maximal : une carte déjà au plafond n'a pas de correction.
      if (cardPower(c) >= cut && c.cost < maxCost) out[String(c.cardId)] = c.cost + 1;
    }
  }
  return out;
}

/**
 * Deck « rareté » : autant de cartes rares que le budget le permet en gardant de quoi finir le
 * deck avec des cartes bon marché, puis complété par celles-ci.
 */
export function rarityDeck(
  rares: readonly DuelCard[],
  fillers: readonly DuelCard[],
  rules: DuelRules,
  rng: () => number,
): DuelCard[] {
  const fillCost = Math.min(...fillers.map((c) => c.cost));
  const deck: DuelCard[] = [];
  let budget = rules.deckBudget;
  for (let guard = 0; guard < 1000 && deck.length < rules.deckSize; guard++) {
    const c = rares[Math.floor(rng() * rares.length)]!;
    const slotsAfter = rules.deckSize - deck.length - 1;
    if (c.cost > budget - slotsAfter * fillCost) break;
    if (deck.filter((d) => d.cardId === c.cardId).length >= rules.maxCopies) continue;
    deck.push(c);
    budget -= c.cost;
  }
  return [
    ...deck,
    ...buildDeck(
      fillers,
      { ...rules, deckSize: rules.deckSize - deck.length, deckBudget: budget },
      rng,
    ),
  ];
}

/** Deck le plus fort possible dans le budget (cartes les plus puissantes d'abord). */
export function strongDeck(pool: readonly DuelCard[], rules: DuelRules): DuelCard[] {
  const minCost = Math.min(...pool.map((c) => c.cost));
  const sorted = [...pool].sort((a, b) => cardPower(b) - cardPower(a));
  const deck: DuelCard[] = [];
  let budget = rules.deckBudget;
  for (const c of sorted) {
    if (deck.length >= rules.deckSize) break;
    const slotsAfter = rules.deckSize - deck.length - 1;
    if (c.cost > budget - slotsAfter * minCost) continue;
    deck.push(c);
    budget -= c.cost;
  }
  return deck;
}

export interface DuelHealth {
  /** Victoires d'un bot qui joue toujours la même posture contre le bot Difficile. */
  stubborn: Record<Position, number>;
  /** Difficile contre Difficile : durée, fins au dernier tour, nuls, côté 0 (miroir). */
  turns: { mean: number; p50: number; p90: number };
  turnLimitShare: number;
  drawShare: number;
  mirrorSide0: number;
  /** Part de chaque posture jouée par le bot Difficile. */
  positionShare: Record<Position, number>;
  /** Duels où le bot Difficile a fait au moins une relève. */
  retreatGames: number;
  /** Deck chargé en Boss+ (et Starter) contre un deck de Bonus et Combo, budget plein. */
  strongVsStarter: number;
  /** Victoires du deck à thème qui a l'avantage de famille sur l'autre. */
  familyEdge: number;
  durationSeconds: number;
}

/**
 * Bilan d'équilibrage du combat v2 (retour #14, cibles du 31/10) : aucune posture ne suffit
 * seule (< 35 %), chacune jouée entre 25 et 45 %, médiane 10 à 13 tours, moins de 5 % au dernier
 * tour, moins de 3 % de nuls, miroir 50 % ± 2, rareté 60 à 70 %, familles +8 à 10 points.
 */
export function duelHealth(opts: {
  pool: readonly DuelCard[];
  rules: DuelRules;
  games: number;
  rng: () => number;
}): DuelHealth {
  const { pool, rules, games, rng } = opts;
  const hard = duelBot('hard');
  const deck = () => buildDeck(pool, rules, rng);
  const rate = (wins: number, n: number) => (n ? wins / n : 0);

  const stubborn = {} as Record<Position, number>;
  for (const p of POSITIONS) {
    let wins = 0;
    for (let g = 0; g < games; g++) {
      const side: Side = g % 2 === 0 ? 0 : 1;
      const bots: [DuelBot, DuelBot] = side === 0 ? [stubbornBot(p), hard] : [hard, stubbornBot(p)];
      if (playDuel([deck(), deck()], bots, rules, rng).winner === side) wins++;
    }
    stubborn[p] = rate(wins, games);
  }

  const turns: number[] = [];
  let limit = 0;
  let draws = 0;
  let side0 = 0;
  let retreatGames = 0;
  const pos = { attack: 0, parry: 0, charge: 0 };
  for (let g = 0; g < games; g++) {
    const d = deck();
    const r = playDuel([d, [...d]], [hard, hard], rules, rng);
    turns.push(r.turns);
    if (r.reason === 'turn_limit') limit++;
    if (r.winner === null) draws++;
    if (r.winner === 0) side0++;
    if (r.retreats[0] + r.retreats[1] > 0) retreatGames++;
    for (const p of POSITIONS) pos[p] += r.positions[0][p] + r.positions[1][p];
  }
  const totalPos = pos.attack + pos.parry + pos.charge;

  // Rareté : un deck chargé en Boss et plus (complété de Starter, budget oblige) contre un deck
  // de Bonus et Combo, budget plein des deux côtés : la rareté aide sans tout décider.
  let strongWins = 0;
  const rares = pool.filter(
    (c) => c.rarity === 'boss' || c.rarity === 'final' || c.rarity === 'hof',
  );
  const commons = pool.filter((c) => c.rarity === 'bonus' || c.rarity === 'combo');
  const fillers = pool.filter((c) => c.rarity === 'starter');
  for (let g = 0; g < games; g++) {
    const strong = rarityDeck(rares, fillers, rules, rng);
    const weak = buildDeck(commons.length ? commons : pool, rules, rng);
    const side: Side = g % 2 === 0 ? 0 : 1;
    const decks: [DuelCard[], DuelCard[]] = side === 0 ? [strong, weak] : [weak, strong];
    if (playDuel(decks, [hard, hard], rules, rng).winner === side) strongWins++;
  }

  let edgeWins = 0;
  let edgeGames = 0;
  for (let g = 0; g < games; g++) {
    const fam = FAMILY_KEYS[Math.floor(rng() * FAMILY_KEYS.length)]!;
    const prey = FAMILY_BEATS[fam];
    const side: Side = g % 2 === 0 ? 0 : 1;
    const mine = buildDeck(pool, rules, rng, { family: fam, familyShare: 0.9 });
    const theirs = buildDeck(pool, rules, rng, { family: prey, familyShare: 0.9 });
    const decks: [DuelCard[], DuelCard[]] = side === 0 ? [mine, theirs] : [theirs, mine];
    const r = playDuel(decks, [hard, hard], rules, rng);
    if (r.winner === null) continue;
    edgeGames++;
    if (r.winner === side) edgeWins++;
  }

  const sorted = [...turns].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const mean = turns.reduce((a, b) => a + b, 0) / Math.max(1, turns.length);
  return {
    stubborn,
    turns: { mean, p50: q(0.5), p90: q(0.9) },
    turnLimitShare: rate(limit, games),
    drawShare: rate(draws, games),
    mirrorSide0: rate(side0, games - draws),
    positionShare: {
      attack: rate(pos.attack, totalPos),
      parry: rate(pos.parry, totalPos),
      charge: rate(pos.charge, totalPos),
    },
    retreatGames: rate(retreatGames, games),
    strongVsStarter: rate(strongWins, games),
    familyEdge: rate(edgeWins, edgeGames),
    durationSeconds: Math.round(mean * (6 + rules.resultSeconds)),
  };
}

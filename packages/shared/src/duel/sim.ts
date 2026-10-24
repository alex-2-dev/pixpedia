import { FAMILY_KEYS, type Family } from '../constants';
import { smartBot, type DuelBot } from './bots';
import {
  DUEL_COST_MAX,
  newDuel,
  resolveTurn,
  type DuelCard,
  type DuelRules,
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
}

/** Un duel complet entre deux bots. */
export function playDuel(
  decks: [DuelCard[], DuelCard[]],
  bots: [DuelBot, DuelBot],
  rules: DuelRules,
  rng: () => number,
): DuelGameResult {
  let state = newDuel(decks, rules, rng);
  while (!state.over) {
    const choices = [bots[0](state, 0, rules, rng), bots[1](state, 1, rules, rng)] as const;
    state = resolveTurn(state, [choices[0], choices[1]], rules).state;
  }
  return { winner: state.over.winner, turns: state.turn, reason: state.over.reason };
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
  const bots = opts.bots ?? [smartBot(), smartBot()];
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

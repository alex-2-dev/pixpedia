import { FAMILY_BEATS, type Family } from '../constants';
import {
  BEATS,
  POSITIONS,
  normalizePosition,
  playable,
  resolveTurn,
  retreatable,
  type DuelCard,
  type DuelChoice,
  type DuelRules,
  type DuelState,
  type DuelUnit,
  type Position,
  type Side,
} from './engine';

/**
 * Bots du duel (§23.0 : 5 premiers matchs, adversaire absent, simulation d'équilibrage). Ils ne
 * voient que ce qu'un joueur voit : leur main, la carte en jeu adverse, les postures déjà
 * jouées ; jamais la main ni le choix secret de l'adversaire.
 */
export type DuelBot = (
  state: DuelState,
  side: Side,
  rules: DuelRules,
  rng: () => number,
) => DuelChoice;

export type BotLevel = 'easy' | 'medium' | 'hard';

const other = (s: Side): Side => (s === 0 ? 1 : 0);

/** Force d'une carte face à la carte adverse (pose et relève). */
function score(c: DuelCard, them: DuelCard | null): number {
  return (
    c.atk +
    c.hp +
    c.def / 2 +
    c.spd / 3 +
    (them && FAMILY_BEATS[c.family as Family] === them.family ? 40 : 0) -
    (them && FAMILY_BEATS[them.family] === c.family ? 25 : 0)
  );
}

/**
 * Carte à poser : la plus forte qu'il peut payer (avantage de famille compris), sauf s'il vaut
 * mieux poser la moins chère et garder de l'énergie pour une bien plus forte au tour suivant.
 */
function pickCard(state: DuelState, side: Side, rules: DuelRules): DuelUnit | null {
  const me = state.sides[side];
  const them = state.sides[other(side)].field?.unit.card ?? null;
  const options = playable(state, side);
  if (!options.length) return null;
  const best = [...options].sort((a, b) => score(b.card, them) - score(a.card, them))[0]!;
  const cheapest = [...options].sort((a, b) => a.card.cost - b.card.cost)[0]!;
  const after = Math.min(rules.energyMax, me.energy - cheapest.card.cost + rules.energyPerTurn);
  const saving =
    cheapest !== best &&
    me.hand.some(
      (u) =>
        u.card.cost > me.energy &&
        u.card.cost <= after &&
        score(u.card, them) > score(best.card, them) + 40,
    );
  return saving ? cheapest : best;
}

/**
 * Valeur d'un échange pour `side` (dégâts infligés et subis, en part des PV, KO compris) si les
 * deux postures sont jouées ce tour, avec la vraie résolution du moteur.
 */
function clashValue(
  state: DuelState,
  side: Side,
  mine: Position,
  theirs: Position,
  rules: DuelRules,
): number {
  const choices: [DuelChoice, DuelChoice] = [{ position: 'parry' }, { position: 'parry' }];
  choices[side] = { position: mine };
  choices[other(side)] = { position: theirs };
  const before = state.sides.map((s) => s.field?.unit.hp ?? 0);
  const max = state.sides.map((s) => s.field?.unit.card.hp ?? 1);
  const { state: after, events } = resolveTurn(state, choices, rules);
  const hp = (s: Side) => after.sides[s].field?.unit.hp ?? 0;
  const lost = (s: Side) => (before[s]! - hp(s)) / max[s]!;
  const ko = (s: Side) => (events.some((e) => e.type === 'destroyed' && e.side === s) ? 1 : 0);
  const energy = events.reduce(
    (n, e) => (e.type === 'energy' && e.side === side ? n + e.amount : n),
    0,
  );
  const spent = mine === 'charge' ? rules.chargeCost : 0;
  return (
    lost(other(side)) -
    lost(side) +
    ko(other(side)) * 0.8 -
    ko(side) * 0.8 +
    (energy - spent) * 0.04
  );
}

/** Matrice des gains de `side` : ligne = sa posture, colonne = celle de l'adversaire. */
export function clashMatrix(state: DuelState, side: Side, rules: DuelRules): number[][] {
  return POSITIONS.map((mine) =>
    POSITIONS.map((theirs) => clashValue(state, side, mine, theirs, rules)),
  );
}

/**
 * Stratégie mixte d'équilibre d'un jeu à somme nulle 3 × 3 (jeu fictif : chacun répond au mieux
 * à la moyenne des coups passés de l'autre ; converge vers l'équilibre).
 */
export function equilibrium(matrix: number[][], rounds = 400): number[] {
  const n = matrix.length;
  const mine = new Array<number>(n).fill(0);
  const theirs = new Array<number>(n).fill(0);
  let r = 0;
  let c = 0;
  for (let t = 0; t < rounds; t++) {
    mine[r]!++;
    theirs[c]!++;
    // Ligne qui gagne le plus contre la moyenne des colonnes, colonne qui perd le moins.
    r = argmax(matrix.map((row) => row.reduce((a, v, j) => a + v * theirs[j]!, 0)));
    c = argmax(matrix[0]!.map((_, j) => -matrix.reduce((a, row, i) => a + row[j]! * mine[i]!, 0)));
  }
  return mine.map((v) => v / rounds);
}

const argmax = (xs: number[]) => xs.reduce((best, v, i) => (v > xs[best]! ? i : best), 0);

function sample(weights: number[], rng: () => number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i]!;
    if (x <= 0) return i;
  }
  return weights.length - 1;
}

/** Posture que l'adversaire joue le plus (3 dernières), et la posture qui la bat. */
function counterToHistory(history: readonly Position[]): Position | null {
  const recent = history.slice(-3);
  if (!recent.length) return null;
  const counts = POSITIONS.map((p) => recent.filter((h) => h === p).length);
  const likely = POSITIONS[argmax(counts)]!;
  return POSITIONS.find((p) => BEATS[p] === likely) ?? null;
}

/** État du tour avec la carte que le bot s'apprête à poser déjà en jeu (pour évaluer). */
function withPosed(state: DuelState, side: Side, unit: DuelUnit): DuelState {
  const s = structuredClone(state);
  const me = s.sides[side];
  me.hand = me.hand.filter((u) => u.uid !== unit.uid);
  me.energy -= unit.card.cost;
  me.field = { unit: structuredClone(unit), position: 'parry' };
  return s;
}

/**
 * Carte adverse supposée quand l'adversaire va poser sans qu'on sache quoi : stats moyennes,
 * sans famille avantageuse (le bot ne voit jamais sa main).
 */
function withProxy(state: DuelState, side: Side, rules: DuelRules): DuelState {
  const s = structuredClone(state);
  const proxy: DuelCard = {
    cardId: 0,
    rarity: 'combo',
    family: s.sides[other(side)].field?.unit.card.family ?? 'action',
    atk: 55,
    def: 55,
    hp: 55,
    spd: 55,
    cost: Math.min(rules.costs.combo, s.sides[side].energy),
  };
  s.sides[side].field = { unit: { uid: -1, card: proxy, hp: proxy.hp }, position: 'parry' };
  return s;
}

/**
 * Bot du duel. Facile : postures surtout au hasard. Moyen : contre la posture que l'adversaire
 * joue le plus, avec 25 % d'imprévu. Difficile : stratégie mixte d'équilibre calculée sur les
 * vrais dégâts du tour, mêlée à 30 % de lecture des habitudes adverses ; relève d'une carte
 * presque KO. Aucun ne boucle : les choix sont tirés, jamais figés.
 */
export function duelBot(level: BotLevel): DuelBot {
  return (state, side, rules, rng) => {
    const me = state.sides[side];
    const themSide = state.sides[other(side)];
    const history = (themSide.history ?? []).map(normalizePosition);
    let play: number | null = null;
    let retreat = false;
    let view = state;
    if (!me.field) {
      const unit = pickCard(state, side, rules);
      if (!unit) return { play: null, position: 'parry' };
      play = unit.uid;
      view = withPosed(state, side, unit);
    } else if (level === 'hard' && themSide.field) {
      // Relève : carte presque KO face à une carte qui la bat, et une meilleure en main.
      const cur = me.field.unit;
      const them = themSide.field.unit.card;
      const swap = retreatable(state, side, rules)
        .filter((u) => u.hp > cur.hp && score(u.card, them) > score(cur.card, them) + 30)
        .sort((a, b) => score(b.card, them) - score(a.card, them))[0];
      if (swap && cur.hp / cur.card.hp < 0.3) {
        play = swap.uid;
        retreat = true;
        const s = structuredClone(state);
        const m = s.sides[side];
        m.hand = [...m.hand.filter((u) => u.uid !== swap.uid), cur];
        m.energy -= rules.retreatCost + swap.card.cost;
        m.field = { unit: structuredClone(swap), position: 'parry' };
        view = s;
      }
    }
    const energy = view.sides[side].energy;
    const canCharge = energy >= rules.chargeCost;
    const done = (position: Position): DuelChoice => ({
      play,
      position: position === 'charge' && !canCharge ? 'attack' : position,
      ...(retreat ? { retreat: true } : {}),
    });
    // Sans carte adverse en jeu : s'il ne peut rien poser, attaquer fait défausser (charger :
    // deux cartes) ; sinon il va poser une carte inconnue, évaluée comme une carte moyenne.
    const them = view.sides[other(side)];
    if (!them.field) {
      const canPose = them.hand.length > 0 && them.energy >= 1;
      if (!canPose) return done(canCharge && level !== 'easy' && rng() < 0.4 ? 'charge' : 'attack');
      view = withProxy(view, other(side), rules);
    }
    if (level === 'easy') {
      return done(POSITIONS[sample([0.5, 0.3, canCharge ? 0.2 : 0], rng)]!);
    }
    if (level === 'medium') {
      const counter = counterToHistory(history);
      if (!counter || rng() < 0.25)
        return done(POSITIONS[sample([0.4, 0.35, canCharge ? 0.25 : 0], rng)]!);
      return done(counter);
    }
    const matrix = clashMatrix(view, side, rules);
    if (!canCharge) matrix[2] = matrix[2]!.map(() => -10);
    const mix = equilibrium(matrix);
    const counter = counterToHistory(history);
    const weights = POSITIONS.map(
      (p, i) => mix[i]! * 0.7 + (counter === p ? 0.3 : 0) + (counter ? 0 : 0.3 * mix[i]!),
    );
    if (!canCharge) weights[2] = 0;
    return done(POSITIONS[sample(weights, rng)]!);
  };
}

/** Bot qui joue toujours la même posture (simulation : aucune posture ne doit suffire seule). */
export function stubbornBot(position: Position): DuelBot {
  return (state, side, rules) => {
    const me = state.sides[side];
    const unit = me.field ? null : pickCard(state, side, rules);
    return { play: unit?.uid ?? null, position };
  };
}

/** Choix au hasard parmi les coups permis. */
export const randomBot: DuelBot = (state, side, _rules, rng) => {
  const options = playable(state, side);
  const position = POSITIONS[Math.floor(rng() * POSITIONS.length)]!;
  if (state.sides[side].field || !options.length) return { position };
  return { play: options[Math.floor(rng() * options.length)]!.uid, position };
};

/** Ancien nom (simulation, tests) : le bot « joueur moyen ». */
export const smartBot = (_bluff = 0.15): DuelBot => duelBot('medium');

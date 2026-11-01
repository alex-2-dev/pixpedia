import { FAMILY_BEATS, type Family, type Rarity } from '../constants';

/**
 * Moteur du duel 1 contre 1 (spec §23.0), en fonctions pures. Version 2 (retour #14 du 31/10) :
 * trois postures qui se battent en triangle, élan, victoire par KO, relève et mort subite.
 * Le serveur est seul juge : il appelle `resolveTurn` avec les choix verrouillés des deux
 * joueurs. Aucune horloge ni hasard ici, sauf le mélange des decks au départ (`rng` fourni).
 *
 * Un tour : chaque joueur sans carte en jeu en pose une de sa main (s'il peut la payer), ou
 * fait la relève de sa carte ; puis chacun choisit sa posture. Les deux choix sont révélés en
 * même temps et le combat est résolu :
 * - Attaque bat Charge (la charge est interrompue, l'attaque frappe plus fort) ;
 * - Parade bat Attaque (l'attaque passe à peine, la parade riposte avec sa DEF) ;
 * - Charge bat Parade (garde brisée : ×1,5, la DEF est ignorée).
 * Répéter la même posture l'affaiblit (élan). Le premier qui met `koToWin` cartes adverses KO
 * gagne ; à partir de `suddenDeathFrom`, les dégâts montent à chaque tour.
 */

export type Position = 'attack' | 'parry' | 'charge';
export const POSITIONS: readonly Position[] = ['attack', 'parry', 'charge'];
export type Side = 0 | 1;

/** Posture d'un ancien duel (v1 : « defense ») ou d'une entrée inconnue : la parade. */
export function normalizePosition(p: unknown): Position {
  return p === 'attack' || p === 'charge' ? p : 'parry';
}

/** Posture qui bat chaque posture (triangle). */
export const BEATS: Record<Position, Position> = {
  attack: 'charge',
  parry: 'attack',
  charge: 'parry',
};

/** Réglages du duel (`economy_config`, clé `duel.rules`). */
export interface DuelRules {
  deckSize: number;
  deckBudget: number;
  maxCopies: number;
  handSize: number;
  energyPerTurn: number;
  energyMax: number;
  costs: Record<Rarity, number>;
  familyBonus: number;
  minDamage: number;
  /** Ancienne fatigue (v1) : 0 = coupée. */
  fatigueFromTurn: number;
  maxTurns: number;
  poseSeconds: number;
  resultSeconds: number;
  disconnectSeconds: number;
  /** KO à infliger pour gagner. */
  koToWin: number;
  /** Énergie payée pour charger, et multiplicateur de la charge. */
  chargeCost: number;
  chargeMultiplier: number;
  /** Part des dégâts d'une attaque qui passe une parade. */
  parryBlock: number;
  /** Riposte de la parade : (DEF − DEF adverse / 2) × ceci. */
  riposte: number;
  /** Bonus de l'attaque qui interrompt une charge. */
  interruptBonus: number;
  /** Énergie gagnée par chacun quand les deux parent. */
  parryEnergy: number;
  /** Élan : perte d'efficacité au 2ᵉ tour d'affilée, puis à partir du 3ᵉ. */
  momentum: [number, number];
  /** Mort subite : à partir de ce tour, +`suddenDeathStep` de dégâts par tour. */
  suddenDeathFrom: number;
  suddenDeathStep: number;
  /** Énergie payée pour rappeler sa carte (en plus du coût de la remplaçante). */
  retreatCost: number;
}

export interface DuelCard {
  cardId: number;
  rarity: Rarity;
  family: Family;
  atk: number;
  def: number;
  hp: number;
  spd: number;
  /** Coût en énergie : celui de la rareté, sauf correction de la saison (`duel.costOverrides`). */
  cost: number;
}

/** Une carte du deck d'un joueur pendant la partie, avec ses PV du moment. */
export interface DuelUnit {
  uid: number;
  card: DuelCard;
  hp: number;
}

export interface DuelSide {
  /** Dessus du deck = index 0. */
  deck: DuelUnit[];
  hand: DuelUnit[];
  field: { unit: DuelUnit; position: Position } | null;
  energy: number;
  /** Cartes de ce joueur détruites (= KO subis). */
  destroyed: number;
  discarded: number;
  /** Postures jouées, la plus récente en dernier (5 au plus, publiques). */
  history?: Position[];
}

export type EndReason = 'ko' | 'out_of_cards' | 'turn_limit' | 'forfeit';

export interface DuelState {
  /** Tour en cours (1 = premier), en phase de pose tant que `over` est nul. */
  turn: number;
  sides: [DuelSide, DuelSide];
  over: { winner: Side | null; reason: EndReason } | null;
}

/**
 * Choix d'un joueur pour le tour : carte posée (uid dans sa main), posture, et relève (sa carte
 * en jeu revient en main, `play` la remplace).
 */
export interface DuelChoice {
  play?: number | null;
  position: Position;
  retreat?: boolean;
}

export type HitKind = 'attack' | 'riposte' | 'charge' | 'interrupt';

export type DuelEvent =
  | { type: 'pose'; side: Side; uid: number; cardId: number }
  | { type: 'retreat'; side: Side; uid: number }
  | { type: 'pass'; side: Side }
  | { type: 'position'; side: Side; position: Position; momentum: number }
  | { type: 'clash'; positions: [Position, Position]; winner: Side | null }
  | {
      type: 'hit';
      from: Side;
      damage: number;
      familyBonus: boolean;
      riposte: boolean;
      kind?: HitKind;
    }
  | { type: 'energy'; side: Side; amount: number }
  | { type: 'destroyed'; side: Side; uid: number }
  | { type: 'discard'; side: Side; reason: 'fatigue' | 'undefended'; uid: number }
  | { type: 'end'; winner: Side | null; reason: EndReason };

/** Coût maximal d'une carte en duel (Hall of Fame), corrections comprises (§23.0). */
export const DUEL_COST_MAX = 6;

export const DUEL_RULES_DEFAULTS: DuelRules = {
  deckSize: 15,
  deckBudget: 40,
  maxCopies: 2,
  handSize: 4,
  energyPerTurn: 2,
  energyMax: 10,
  // v2 : Hall of Fame à 5 (au lieu de 6) pour que la rareté aide (pnpm sim:duel --health).
  costs: { starter: 1, bonus: 2, combo: 3, boss: 4, final: 5, hof: 5 },
  familyBonus: 0.3,
  minDamage: 5,
  // v2 (31/10) : plus de fatigue ; victoire par KO, mort subite dès le tour 12, 20 tours au plus.
  fatigueFromTurn: 0,
  maxTurns: 20,
  poseSeconds: 10,
  resultSeconds: 3.5,
  disconnectSeconds: 30,
  koToWin: 5,
  chargeCost: 1,
  chargeMultiplier: 1.5,
  parryBlock: 0.2,
  riposte: 1.3,
  interruptBonus: 0.45,
  parryEnergy: 1,
  momentum: [0.15, 0.3],
  suddenDeathFrom: 12,
  suddenDeathStep: 0.2,
  retreatCost: 1,
};

const other = (s: Side): Side => (s === 0 ? 1 : 0);

/** Cartes qu'il reste à un joueur (en jeu, en main, dans le deck). */
export function cardsLeft(side: DuelSide): number {
  return side.deck.length + side.hand.length + (side.field ? 1 : 0);
}

/** PV restants d'un joueur : la carte en jeu avec ses dégâts, les autres entières. */
export function hpLeft(side: DuelSide): number {
  return (
    side.deck.reduce((a, u) => a + u.hp, 0) +
    side.hand.reduce((a, u) => a + u.hp, 0) +
    (side.field?.unit.hp ?? 0)
  );
}

/** Part des PV de départ qu'il reste (départage au dernier tour). */
function hpShare(side: DuelSide): number {
  const units = [...side.deck, ...side.hand, ...(side.field ? [side.field.unit] : [])];
  const max = units.reduce((a, u) => a + u.card.hp, 0);
  return max ? hpLeft(side) / max : 0;
}

/** Deck réglementaire : taille, budget de coût, exemplaires d'un même jeu. */
export function deckIssues(cards: readonly DuelCard[], rules: DuelRules): string[] {
  const issues: string[] = [];
  if (cards.length !== rules.deckSize) issues.push(`${rules.deckSize} cartes attendues`);
  const cost = cards.reduce((a, c) => a + c.cost, 0);
  if (cost > rules.deckBudget) issues.push(`coût ${cost} au-delà de ${rules.deckBudget}`);
  const copies = new Map<number, number>();
  for (const c of cards) copies.set(c.cardId, (copies.get(c.cardId) ?? 0) + 1);
  if ([...copies.values()].some((n) => n > rules.maxCopies)) {
    issues.push(`${rules.maxCopies} exemplaires d'un même jeu au plus`);
  }
  return issues;
}

/** Début de partie : decks mélangés, mains de départ, premier tour ouvert (énergie versée). */
export function newDuel(
  decks: [readonly DuelCard[], readonly DuelCard[]],
  rules: DuelRules,
  rng: () => number,
): DuelState {
  let uid = 0;
  const sides = decks.map((deck) => {
    const units = deck.map((card) => ({ uid: ++uid, card, hp: card.hp }));
    for (let i = units.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [units[i], units[j]] = [units[j]!, units[i]!];
    }
    return {
      deck: units.slice(rules.handSize),
      hand: units.slice(0, rules.handSize),
      field: null,
      energy: 0,
      destroyed: 0,
      discarded: 0,
      history: [] as Position[],
    } satisfies DuelSide;
  }) as [DuelSide, DuelSide];
  const state: DuelState = { turn: 0, sides, over: null };
  return beginTurn(state, rules, []);
}

/** Ouverture d'un tour : énergie, puis l'ancienne fatigue si elle est réglée (v1). */
function beginTurn(state: DuelState, rules: DuelRules, events: DuelEvent[]): DuelState {
  state.turn += 1;
  for (const side of [0, 1] as const) {
    const s = state.sides[side];
    s.energy = Math.min(rules.energyMax, s.energy + rules.energyPerTurn);
    if (rules.fatigueFromTurn > 0 && state.turn >= rules.fatigueFromTurn) {
      const top = s.deck.shift();
      if (top) {
        s.discarded++;
        events.push({ type: 'discard', side, reason: 'fatigue', uid: top.uid });
      }
    }
  }
  checkEnd(state, rules, events, false);
  return state;
}

/** Cartes de la main que le joueur peut poser (sa carte en jeu est détruite ou absente). */
export function playable(state: DuelState, side: Side): DuelUnit[] {
  const s = state.sides[side];
  if (s.field) return [];
  return s.hand.filter((u) => u.card.cost <= s.energy);
}

/** Cartes de la main qui peuvent remplacer la carte en jeu par une relève (énergie comprise). */
export function retreatable(state: DuelState, side: Side, rules: DuelRules): DuelUnit[] {
  const s = state.sides[side];
  if (!s.field) return [];
  return s.hand.filter((u) => u.card.cost + rules.retreatCost <= s.energy);
}

/** Combien de fois d'affilée la posture aura été jouée si on la rejoue ce tour. */
export function streakOf(side: DuelSide, position: Position): number {
  const h = side.history ?? [];
  let n = 1;
  for (let i = h.length - 1; i >= 0 && h[i] === position; i--) n++;
  return n;
}

/** Efficacité d'une posture selon l'élan (1 au 1er tour, puis −15 %, puis −30 %). */
export function momentumFactor(streak: number, rules: DuelRules): number {
  if (streak <= 1) return 1;
  return 1 - (streak === 2 ? rules.momentum[0] : rules.momentum[1]);
}

/** Multiplicateur de la mort subite pour le tour (1 avant `suddenDeathFrom`). */
export function suddenDeath(turn: number, rules: DuelRules): number {
  if (turn < rules.suddenDeathFrom) return 1;
  return 1 + rules.suddenDeathStep * (turn - rules.suddenDeathFrom + 1);
}

/**
 * Choix par défaut (temps écoulé, déconnexion) : la carte en jeu garde sa posture (une charge
 * devient une parade) ; sans carte en jeu, la moins chère qu'il peut payer est posée en parade.
 */
export function defaultChoice(state: DuelState, side: Side): DuelChoice {
  const s = state.sides[side];
  if (s.field) {
    const kept = normalizePosition(s.field.position);
    return { position: kept === 'charge' ? 'parry' : kept };
  }
  const cheapest = [...playable(state, side)].sort(
    (a, b) => a.card.cost - b.card.cost || a.uid - b.uid,
  )[0];
  return { play: cheapest?.uid ?? null, position: 'parry' };
}

/**
 * Corrige un choix invalide : on ne pose que si sa carte en jeu manque, une carte de sa main
 * qu'on peut payer ; poser n'est pas facultatif quand c'est possible (sinon la moins chère).
 * Une relève n'est gardée que si elle est payable ; une charge sans énergie devient une attaque.
 */
export function sanitizeChoice(
  state: DuelState,
  side: Side,
  choice: DuelChoice | null,
  rules: DuelRules = DUEL_RULES_DEFAULTS,
): DuelChoice {
  if (!choice) return defaultChoice(state, side);
  const position = normalizePosition(choice.position);
  const s = state.sides[side];
  if (s.field) {
    if (choice.retreat) {
      const pick = retreatable(state, side, rules).find((u) => u.uid === choice.play);
      if (pick) {
        const left = s.energy - rules.retreatCost - pick.card.cost;
        return {
          play: pick.uid,
          retreat: true,
          position: position === 'charge' && left < rules.chargeCost ? 'attack' : position,
        };
      }
    }
    return { position: position === 'charge' && s.energy < rules.chargeCost ? 'attack' : position };
  }
  const options = playable(state, side);
  const pick = options.find((u) => u.uid === choice.play) ?? null;
  const base = pick ? { play: pick.uid } : { play: defaultChoice(state, side).play ?? null };
  const unit = s.hand.find((u) => u.uid === base.play);
  const left = s.energy - (unit?.card.cost ?? 0);
  return {
    ...base,
    position: position === 'charge' && left < rules.chargeCost ? 'attack' : position,
  };
}

/**
 * Dégâts d'une frappe d'`attacker` sur `defender` (avant élan et mort subite) :
 * `max(min, ATK − DEF/2)`, +20 % contre la famille suivante de la roue. Une charge qui brise une
 * parade ignore la DEF (`ignoreDef`).
 */
export function damage(
  attacker: DuelCard,
  defender: DuelCard,
  rules: DuelRules,
  opts: { ignoreDef?: boolean } = {},
): { damage: number; familyBonus: boolean } {
  const base = opts.ignoreDef ? attacker.atk : attacker.atk - defender.def / 2;
  const familyBonus = FAMILY_BEATS[attacker.family] === defender.family;
  const raw = Math.max(rules.minDamage, base) * (familyBonus ? 1 + rules.familyBonus : 1);
  return { damage: raw, familyBonus };
}

/**
 * Résout un tour à partir des deux choix (déjà verrouillés), puis ouvre le tour suivant.
 * Ne modifie pas `state` : renvoie le nouvel état et les événements, dans l'ordre, pour
 * l'animation et le replay.
 */
export function resolveTurn(
  previous: DuelState,
  choices: [DuelChoice | null, DuelChoice | null],
  rules: DuelRules,
): { state: DuelState; events: DuelEvent[] } {
  if (previous.over) return { state: previous, events: [] };
  const state = structuredClone(previous);
  const events: DuelEvent[] = [];
  const picks = ([0, 1] as const).map((side) => sanitizeChoice(state, side, choices[side], rules));

  // 1. Relève et pose (énergie payée, une carte piochée à la pose), puis postures révélées.
  const momentum: [number, number] = [1, 1];
  for (const side of [0, 1] as const) {
    const s = state.sides[side];
    s.history ??= [];
    const pick = picks[side]!;
    if (s.field && pick.retreat) {
      const back = s.field.unit;
      const i = s.hand.findIndex((u) => u.uid === pick.play);
      const [unit] = s.hand.splice(i, 1);
      s.hand.push(back);
      s.energy -= rules.retreatCost + unit!.card.cost;
      s.field = { unit: unit!, position: pick.position };
      events.push({ type: 'retreat', side, uid: back.uid });
      events.push({ type: 'pose', side, uid: unit!.uid, cardId: unit!.card.cardId });
    } else if (!s.field) {
      const i = s.hand.findIndex((u) => u.uid === pick.play);
      if (i < 0) {
        events.push({ type: 'pass', side });
        continue;
      }
      const [unit] = s.hand.splice(i, 1);
      s.energy -= unit!.card.cost;
      s.field = { unit: unit!, position: pick.position };
      const drawn = s.deck.shift();
      if (drawn) s.hand.push(drawn);
      events.push({ type: 'pose', side, uid: unit!.uid, cardId: unit!.card.cardId });
    }
    const streak = streakOf(s, pick.position);
    momentum[side] = momentumFactor(streak, rules);
    s.field!.position = pick.position;
    s.history = [...s.history, pick.position].slice(-5);
    if (pick.position === 'charge') s.energy -= rules.chargeCost;
    events.push({ type: 'position', side, position: pick.position, momentum: momentum[side] });
  }

  // 2. Combat.
  const fury = suddenDeath(state.turn, rules);
  /** Dégâts d'une frappe (élan et mort subite compris), sans les appliquer. */
  const strike = (from: Side, kind: HitKind, factor: number, ignoreDef = false) => {
    const atk = state.sides[from].field!.unit.card;
    const def = state.sides[other(from)].field!.unit.card;
    const d = damage(atk, def, rules, { ignoreDef });
    const dealt = Math.max(1, Math.round(d.damage * factor * momentum[from] * fury));
    return { from, kind, dealt, familyBonus: d.familyBonus };
  };
  const apply = (h: ReturnType<typeof strike>) => {
    const target = state.sides[other(h.from)].field!.unit;
    target.hp = Math.max(0, target.hp - h.dealt);
    events.push({
      type: 'hit',
      from: h.from,
      damage: h.dealt,
      familyBonus: h.familyBonus,
      riposte: h.kind === 'riposte',
      kind: h.kind,
    });
  };
  const hit = (from: Side, kind: HitKind, factor: number, ignoreDef = false) =>
    apply(strike(from, kind, factor, ignoreDef));
  const alive = (s: Side) => (state.sides[s].field?.unit.hp ?? 0) > 0;
  const [a, b] = state.sides;
  if (a.field && b.field) {
    const pos: [Position, Position] = [a.field.position, b.field.position];
    const winner: Side | null = BEATS[pos[0]] === pos[1] ? 0 : BEATS[pos[1]] === pos[0] ? 1 : null;
    events.push({ type: 'clash', positions: pos, winner });
    const faster = (): Side | null =>
      a.field!.unit.card.spd === b.field!.unit.card.spd
        ? null
        : a.field!.unit.card.spd > b.field!.unit.card.spd
          ? 0
          : 1;
    /** Les deux frappent : le plus rapide d'abord, l'autre s'il tient encore ; même VIT : ensemble. */
    const exchange = (kind: HitKind, factor: number) => {
      const first = faster();
      if (first === null) {
        // Même VIT : les deux coups partent ensemble (dégâts calculés avant les PV).
        const both = [strike(0, kind, factor), strike(1, kind, factor)];
        both.forEach(apply);
        return;
      }
      hit(first, kind, factor);
      if (alive(other(first))) hit(other(first), kind === 'attack' ? 'riposte' : kind, factor);
    };
    if (pos[0] === pos[1]) {
      if (pos[0] === 'attack') exchange('attack', 1);
      else if (pos[0] === 'charge') exchange('charge', rules.chargeMultiplier);
      else {
        for (const side of [0, 1] as const) {
          const s = state.sides[side];
          const before = s.energy;
          s.energy = Math.min(rules.energyMax, s.energy + rules.parryEnergy);
          if (s.energy > before) events.push({ type: 'energy', side, amount: s.energy - before });
        }
      }
    } else {
      const w = winner!;
      const l = other(w);
      if (pos[w] === 'parry') {
        // Parade contre attaque : l'attaque passe à peine (moins si la parade a de l'élan),
        // puis la parade riposte avec sa DEF.
        const blocked = (1 - rules.parryBlock) * momentum[w];
        hit(l, 'attack', 1 - blocked);
        if (alive(w)) {
          const p = state.sides[w].field!.unit.card;
          const t = state.sides[l].field!.unit.card;
          const familyBonus = FAMILY_BEATS[p.family] === t.family;
          const base = Math.max(rules.minDamage, p.def - t.def / 2) * rules.riposte;
          apply({
            from: w,
            kind: 'riposte',
            dealt: Math.max(
              1,
              Math.round(base * (familyBonus ? 1 + rules.familyBonus : 1) * momentum[w] * fury),
            ),
            familyBonus,
          });
        }
      } else if (pos[w] === 'attack') {
        // Attaque contre charge : la charge est interrompue, l'attaque frappe plus fort.
        hit(w, 'interrupt', 1 + rules.interruptBonus);
      } else {
        // Charge contre parade : garde brisée, DEF ignorée.
        hit(w, 'charge', rules.chargeMultiplier, true);
      }
    }
  } else {
    // Une carte attaque (ou charge) un joueur sans carte en jeu : il défausse le dessus de son
    // deck (deux cartes pour une charge).
    for (const side of [0, 1] as const) {
      const me = state.sides[side];
      const them = state.sides[other(side)];
      if (!me.field || them.field || me.field.position === 'parry') continue;
      const n = me.field.position === 'charge' ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const top = them.deck.shift();
        if (!top) break;
        them.discarded++;
        events.push({ type: 'discard', side: other(side), reason: 'undefended', uid: top.uid });
      }
    }
  }
  for (const side of [0, 1] as const) {
    const s = state.sides[side];
    if (s.field && s.field.unit.hp <= 0) {
      events.push({ type: 'destroyed', side, uid: s.field.unit.uid });
      s.destroyed++;
      s.field = null;
    }
  }

  // 3. Fin de partie, sinon tour suivant.
  if (!checkEnd(state, rules, events, true)) beginTurn(state, rules, events);
  return { state, events };
}

/** KO à infliger, plus de cartes, ou limite de tours atteinte (après le dernier tour). */
function checkEnd(
  state: DuelState,
  rules: DuelRules,
  events: DuelEvent[],
  afterResolution: boolean,
): boolean {
  if (state.over) return true;
  const out = state.sides.map((s) => cardsLeft(s) === 0);
  const koed = state.sides.map((s) => s.destroyed >= rules.koToWin);
  let end: DuelState['over'] = null;
  if (koed[0] || koed[1]) {
    const [d0, d1] = state.sides.map((s) => s.destroyed) as [number, number];
    end = { winner: koed[0] && koed[1] && d0 === d1 ? null : d0 > d1 ? 1 : 0, reason: 'ko' };
  } else if (out[0] || out[1]) {
    end = { winner: out[0] && out[1] ? null : out[0] ? 1 : 0, reason: 'out_of_cards' };
  } else if (afterResolution && state.turn >= rules.maxTurns) {
    // Le moins de KO subis, puis la plus grande part de PV restants, sinon match nul.
    const [d0, d1] = state.sides.map((s) => s.destroyed) as [number, number];
    const [h0, h1] = state.sides.map(hpShare) as [number, number];
    const winner: Side | null =
      d0 !== d1 ? (d0 < d1 ? 0 : 1) : Math.abs(h0 - h1) > 1e-9 ? (h0 > h1 ? 0 : 1) : null;
    end = { winner, reason: 'turn_limit' };
  }
  if (!end) return false;
  state.over = end;
  events.push({ type: 'end', winner: end.winner, reason: end.reason });
  return true;
}

/** Abandon (ou déconnexion de plus de `disconnectSeconds`) : l'autre joueur gagne. */
export function forfeit(
  previous: DuelState,
  loser: Side,
): { state: DuelState; events: DuelEvent[] } {
  if (previous.over) return { state: previous, events: [] };
  const state = structuredClone(previous);
  state.over = { winner: other(loser), reason: 'forfeit' };
  return { state, events: [{ type: 'end', winner: other(loser), reason: 'forfeit' }] };
}

/**
 * Vue d'un joueur : tout son côté, et de l'adversaire seulement ce qui est public (carte en jeu
 * et sa posture, postures jouées, KO, nombre de cartes en main et dans le deck, énergie).
 * Jamais sa main.
 */
export function playerView(state: DuelState, side: Side, rules: DuelRules = DUEL_RULES_DEFAULTS) {
  const me = state.sides[side];
  const them = state.sides[other(side)];
  const field = (f: DuelSide['field']) =>
    f ? { unit: f.unit, position: normalizePosition(f.position) } : null;
  return {
    turn: state.turn,
    over: state.over,
    koToWin: rules.koToWin,
    suddenDeath: suddenDeath(state.turn, rules),
    me: {
      hand: me.hand,
      field: field(me.field),
      energy: me.energy,
      deck: me.deck.length,
      left: cardsLeft(me),
      playable: playable(state, side).map((u) => u.uid),
      retreatable: retreatable(state, side, rules).map((u) => u.uid),
      history: (me.history ?? []).map(normalizePosition),
      /** KO infligés à l'adversaire. */
      ko: them.destroyed,
    },
    opponent: {
      field: field(them.field),
      energy: them.energy,
      hand: them.hand.length,
      deck: them.deck.length,
      left: cardsLeft(them),
      history: (them.history ?? []).map(normalizePosition),
      ko: me.destroyed,
    },
  };
}

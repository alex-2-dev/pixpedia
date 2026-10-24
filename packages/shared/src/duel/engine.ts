import { FAMILY_BEATS, type Family, type Rarity } from '../constants';

/**
 * Moteur du duel 1 contre 1 (spec §23.0, règles validées le 14/10/2026), en fonctions pures.
 * Le serveur est seul juge : il appelle `resolveTurn` avec les choix verrouillés des deux
 * joueurs. Aucune horloge ni hasard ici, sauf le mélange des decks au départ (`rng` fourni).
 *
 * Un tour : chaque joueur sans carte en jeu en pose une de sa main (s'il peut la payer), puis
 * chacun choisit la position de sa carte (attaque ou défense) ; les deux choix sont révélés en
 * même temps et le combat est résolu. Ta vie, c'est ton deck : celui qui n'a plus de cartes
 * (en jeu, en main, dans le deck) perd.
 */

export type Position = 'attack' | 'defense';
export type Side = 0 | 1;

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
  fatigueFromTurn: number;
  maxTurns: number;
  poseSeconds: number;
  resultSeconds: number;
  disconnectSeconds: number;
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
  destroyed: number;
  discarded: number;
}

export type EndReason = 'out_of_cards' | 'turn_limit' | 'forfeit';

export interface DuelState {
  /** Tour en cours (1 = premier), en phase de pose tant que `over` est nul. */
  turn: number;
  sides: [DuelSide, DuelSide];
  over: { winner: Side | null; reason: EndReason } | null;
}

/** Choix d'un joueur pour le tour : carte posée (uid dans sa main) et position. */
export interface DuelChoice {
  play?: number | null;
  position: Position;
}

export type DuelEvent =
  | { type: 'pose'; side: Side; uid: number; cardId: number }
  | { type: 'pass'; side: Side }
  | { type: 'position'; side: Side; position: Position }
  | { type: 'hit'; from: Side; damage: number; familyBonus: boolean; riposte: boolean }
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
  costs: { starter: 1, bonus: 2, combo: 3, boss: 4, final: 5, hof: 6 },
  familyBonus: 0.2,
  minDamage: 5,
  // 16/10 : fatigue au tour 6 et limite à 24 tours (au lieu de 10 et 20) : la moitié des duels
  // se gagnent en vidant le deck adverse, plutôt qu'aux points (pnpm sim:duel).
  fatigueFromTurn: 6,
  maxTurns: 24,
  poseSeconds: 10,
  resultSeconds: 3.5,
  disconnectSeconds: 30,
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
    } satisfies DuelSide;
  }) as [DuelSide, DuelSide];
  const state: DuelState = { turn: 0, sides, over: null };
  return beginTurn(state, rules, []);
}

/** Ouverture d'un tour : énergie, puis fatigue à partir du tour `fatigueFromTurn`. */
function beginTurn(state: DuelState, rules: DuelRules, events: DuelEvent[]): DuelState {
  state.turn += 1;
  for (const side of [0, 1] as const) {
    const s = state.sides[side];
    s.energy = Math.min(rules.energyMax, s.energy + rules.energyPerTurn);
    if (state.turn >= rules.fatigueFromTurn) {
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

/**
 * Choix par défaut (temps écoulé, déconnexion) : la carte en jeu garde sa position ; sans carte
 * en jeu, la moins chère qu'il peut payer est posée en défense.
 */
export function defaultChoice(state: DuelState, side: Side): DuelChoice {
  const s = state.sides[side];
  if (s.field) return { position: s.field.position };
  const cheapest = [...playable(state, side)].sort(
    (a, b) => a.card.cost - b.card.cost || a.uid - b.uid,
  )[0];
  return { play: cheapest?.uid ?? null, position: 'defense' };
}

/**
 * Corrige un choix invalide : on ne pose que si sa carte en jeu manque, une carte de sa main
 * qu'on peut payer ; poser n'est pas facultatif quand c'est possible (sinon la moins chère).
 */
export function sanitizeChoice(
  state: DuelState,
  side: Side,
  choice: DuelChoice | null,
): DuelChoice {
  if (!choice) return defaultChoice(state, side);
  const position: Position = choice.position === 'attack' ? 'attack' : 'defense';
  if (state.sides[side].field) return { position };
  const options = playable(state, side);
  const pick = options.find((u) => u.uid === choice.play) ?? null;
  if (pick) return { play: pick.uid, position };
  return { ...defaultChoice(state, side), position };
}

/** Dégâts d'une frappe : `max(min, ATK − DEF/2)` contre une attaque, `− DEF` contre une défense. */
export function damage(
  attacker: DuelCard,
  defender: DuelCard,
  defenderPosition: Position,
  rules: DuelRules,
): { damage: number; familyBonus: boolean } {
  const base =
    defenderPosition === 'attack' ? attacker.atk - defender.def / 2 : attacker.atk - defender.def;
  const familyBonus = FAMILY_BEATS[attacker.family] === defender.family;
  const raw = Math.max(rules.minDamage, base) * (familyBonus ? 1 + rules.familyBonus : 1);
  return { damage: Math.round(raw), familyBonus };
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
  const picks = ([0, 1] as const).map((side) => sanitizeChoice(state, side, choices[side]));

  // 1. Pose (énergie payée, une carte piochée) et positions, révélées en même temps.
  for (const side of [0, 1] as const) {
    const s = state.sides[side];
    const pick = picks[side]!;
    if (!s.field) {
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
    s.field!.position = pick.position;
    events.push({ type: 'position', side, position: pick.position });
  }

  // 2. Combat.
  const [a, b] = state.sides;
  const hit = (from: Side, riposte: boolean) => {
    const atk = state.sides[from].field!;
    const def = state.sides[other(from)].field!;
    const d = damage(atk.unit.card, def.unit.card, def.position, rules);
    def.unit.hp = Math.max(0, def.unit.hp - d.damage);
    events.push({ type: 'hit', from, damage: d.damage, familyBonus: d.familyBonus, riposte });
  };
  if (a.field && b.field) {
    const pa = a.field.position;
    const pb = b.field.position;
    if (pa === 'attack' && pb === 'attack') {
      const va = a.field.unit.card.spd;
      const vb = b.field.unit.card.spd;
      if (va === vb) {
        // Même vitesse : les deux frappent en même temps (dégâts calculés avant les PV).
        hit(0, false);
        hit(1, false);
      } else {
        const first: Side = va > vb ? 0 : 1;
        hit(first, false);
        if (state.sides[other(first)].field!.unit.hp > 0) hit(other(first), true);
      }
    } else if (pa === 'attack') {
      hit(0, false);
    } else if (pb === 'attack') {
      hit(1, false);
    }
  } else {
    // Une carte attaque un joueur sans carte en jeu : il défausse le dessus de son deck.
    for (const side of [0, 1] as const) {
      const me = state.sides[side];
      const them = state.sides[other(side)];
      if (me.field?.position === 'attack' && !them.field) {
        const top = them.deck.shift();
        if (top) {
          them.discarded++;
          events.push({ type: 'discard', side: other(side), reason: 'undefended', uid: top.uid });
        }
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

/** Plus de cartes, ou limite de tours atteinte (après le dernier tour). */
function checkEnd(
  state: DuelState,
  rules: DuelRules,
  events: DuelEvent[],
  afterResolution: boolean,
): boolean {
  if (state.over) return true;
  const out = state.sides.map((s) => cardsLeft(s) === 0);
  let end: DuelState['over'] = null;
  if (out[0] || out[1]) {
    end = { winner: out[0] && out[1] ? null : out[0] ? 1 : 0, reason: 'out_of_cards' };
  } else if (afterResolution && state.turn >= rules.maxTurns) {
    // Le plus de cartes restantes, puis le plus de PV restants, sinon match nul.
    const [ca, cb] = state.sides.map(cardsLeft) as [number, number];
    const [ha, hb] = state.sides.map(hpLeft) as [number, number];
    const winner: Side | null =
      ca !== cb ? (ca > cb ? 0 : 1) : ha !== hb ? (ha > hb ? 0 : 1) : null;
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
 * et sa position, nombre de cartes en main et dans le deck, énergie). Jamais sa main.
 */
export function playerView(state: DuelState, side: Side) {
  const me = state.sides[side];
  const them = state.sides[other(side)];
  return {
    turn: state.turn,
    over: state.over,
    me: {
      hand: me.hand,
      field: me.field,
      energy: me.energy,
      deck: me.deck.length,
      left: cardsLeft(me),
      playable: playable(state, side).map((u) => u.uid),
    },
    opponent: {
      field: them.field,
      energy: them.energy,
      hand: them.hand.length,
      deck: them.deck.length,
      left: cardsLeft(them),
    },
  };
}

import { describe, expect, it } from 'vitest';
import type { Family } from '../constants';
import {
  DUEL_RULES_DEFAULTS as R,
  damage,
  deckIssues,
  defaultChoice,
  newDuel,
  normalizePosition,
  playerView,
  resolveTurn,
  suddenDeath,
  type DuelCard,
  type DuelEvent,
  type DuelSide,
  type DuelState,
  type DuelUnit,
  type Position,
} from './engine';

let id = 0;
const card = (o: Partial<DuelCard> = {}): DuelCard => ({
  cardId: ++id,
  rarity: 'starter',
  family: 'action',
  atk: 50,
  def: 20,
  hp: 60,
  spd: 50,
  cost: 1,
  ...o,
});
let uid = 1000;
const unit = (c: DuelCard, hp = c.hp): DuelUnit => ({ uid: ++uid, card: c, hp });
const side = (o: Partial<DuelSide> = {}): DuelSide => ({
  deck: [unit(card()), unit(card()), unit(card())],
  hand: [unit(card())],
  field: null,
  energy: 2,
  destroyed: 0,
  discarded: 0,
  ...o,
});
const state = (a: Partial<DuelSide>, b: Partial<DuelSide>, turn = 1): DuelState => ({
  turn,
  sides: [side(a), side(b)],
  over: null,
});
const onField = (c: DuelCard, position: Position = 'attack', hp?: number) => ({
  field: { unit: unit(c, hp), position },
});
const hits = (events: DuelEvent[]) =>
  events.flatMap((e) =>
    e.type === 'hit' ? [{ from: e.from, damage: e.damage, kind: e.kind }] : [],
  );
// Deux cartes de référence : A plus rapide, B plus solide.
const A = () => card({ atk: 60, def: 20, hp: 99, spd: 50 });
const B = () => card({ atk: 60, def: 40, hp: 99, spd: 40 });
const duelOf = (a: Partial<DuelSide>, b: Partial<DuelSide>, turn = 1) => state(a, b, turn);
const play = (s: DuelState, p0: Position, p1: Position) =>
  resolveTurn(s, [{ position: p0 }, { position: p1 }], R);

describe('duel : mise en place', () => {
  it('deck réglementaire : 15 cartes, budget 40, 2 exemplaires au plus', () => {
    const ok = Array.from({ length: 15 }, () => card({ cost: 2 }));
    expect(deckIssues(ok, R)).toEqual([]);
    expect(deckIssues(ok.slice(1), R)).toEqual(['15 cartes attendues']);
    expect(
      deckIssues(
        ok.map((c) => ({ ...c, cost: 3 })),
        R,
      ),
    ).toEqual(['coût 45 au-delà de 40']);
    const triple = card();
    expect(deckIssues([triple, triple, triple, ...ok.slice(3)], R)).toEqual([
      "2 exemplaires d'un même jeu au plus",
    ]);
  });
  it('main de 4, le reste dans le deck, 2 d’énergie au tour 1', () => {
    const deck = Array.from({ length: 15 }, () => card());
    const s = newDuel([deck, deck], R, () => 0.5);
    expect(s.turn).toBe(1);
    for (const p of s.sides) {
      expect(p.hand).toHaveLength(4);
      expect(p.deck).toHaveLength(11);
      expect(p.energy).toBe(2);
    }
  });
});

describe('duel v2 : le triangle des postures (retour #14)', () => {
  it('attaque contre attaque : la plus rapide frappe d’abord, l’autre riposte', () => {
    const { events } = play(duelOf(onField(A()), onField(B())), 'attack', 'attack');
    // A : 60 − 40/2 = 40 ; B : 60 − 20/2 = 50.
    expect(hits(events)).toEqual([
      { from: 0, damage: 40, kind: 'attack' },
      { from: 1, damage: 50, kind: 'riposte' },
    ]);
    expect(events).toContainEqual({ type: 'clash', positions: ['attack', 'attack'], winner: null });
  });
  it('parade bat attaque : l’attaque passe à 20 %, la parade riposte avec sa DEF', () => {
    const { events } = play(duelOf(onField(A()), onField(B())), 'attack', 'parry');
    // 40 × 0,2 = 8 ; riposte (40 − 20/2) × 1,3 = 39.
    expect(hits(events)).toEqual([
      { from: 0, damage: 8, kind: 'attack' },
      { from: 1, damage: 39, kind: 'riposte' },
    ]);
    expect(events).toContainEqual({ type: 'clash', positions: ['attack', 'parry'], winner: 1 });
  });
  it('charge bat parade : garde brisée, ×1,5 sans la DEF, 1 d’énergie payée', () => {
    const s = duelOf({ ...onField(A()), energy: 3 }, onField(B()));
    const { state: next, events } = play(s, 'charge', 'parry');
    expect(hits(events)).toEqual([{ from: 0, damage: 90, kind: 'charge' }]);
    expect(next.sides[0].energy).toBe(3 - 1 + R.energyPerTurn);
    expect(events).toContainEqual({ type: 'clash', positions: ['charge', 'parry'], winner: 0 });
  });
  it('attaque bat charge : la charge est interrompue, l’attaque frappe +45 %', () => {
    const { events } = play(
      duelOf({ ...onField(A()), energy: 3 }, onField(B())),
      'charge',
      'attack',
    );
    // B : 50 × 1,45 = 72,5 → 73 ; la charge ne frappe pas.
    expect(hits(events)).toEqual([{ from: 1, damage: 73, kind: 'interrupt' }]);
  });
  it('parade contre parade : personne ne frappe, +1 d’énergie chacun', () => {
    const { events } = play(duelOf(onField(A()), onField(B())), 'parry', 'parry');
    expect(hits(events)).toEqual([]);
    expect(events.filter((e) => e.type === 'energy')).toHaveLength(2);
  });
  it('charge contre charge : les deux frappent ×1,5, la plus rapide d’abord', () => {
    const s = duelOf({ ...onField(A()), energy: 3 }, { ...onField(B()), energy: 3 });
    expect(hits(play(s, 'charge', 'charge').events)).toEqual([
      { from: 0, damage: 60, kind: 'charge' },
      { from: 1, damage: 75, kind: 'charge' },
    ]);
  });
  it('charge sans énergie : devient une attaque', () => {
    const s = duelOf({ ...onField(A()), energy: 0 }, onField(B()));
    const { events } = play(s, 'charge', 'parry');
    expect(events).toContainEqual({ type: 'position', side: 0, position: 'attack', momentum: 1 });
  });
  it('même vitesse : les deux frappent en même temps, même si l’un tombe', () => {
    const s = duelOf(onField(card({ atk: 99, hp: 99 })), onField(card({ atk: 99 }), 'attack', 10));
    const { state: next, events } = play(s, 'attack', 'attack');
    expect(hits(events).map((h) => h.from)).toEqual([0, 1]);
    expect(next.sides[1].field).toBeNull();
    // 99 − (99 − 20/2) = 10 : la carte tombée a quand même frappé.
    expect(next.sides[0].field?.unit.hp).toBe(10);
  });
  it('dégâts : 5 au minimum, +30 % contre la famille suivante de la roue', () => {
    const weak = card({ atk: 10 });
    const wall = card({ def: 99 });
    expect(damage(weak, wall, R).damage).toBe(5);
    const action = card({ atk: 60, family: 'action' });
    const strat = card({ def: 20, family: 'strategie' as Family });
    expect(damage(action, strat, R)).toEqual({ damage: 65, familyBonus: true });
    expect(damage(strat, action, R).familyBonus).toBe(false);
  });
});

describe('duel v2 : élan, relève, mort subite', () => {
  it('élan : la même posture rejouée perd 15 %, puis 30 %', () => {
    const s = duelOf({ ...onField(A()), history: ['attack'] }, onField(B()));
    const first = hits(play(s, 'attack', 'attack').events)[0]!;
    expect(first).toEqual({ from: 0, damage: 34, kind: 'attack' });
    const s3 = duelOf({ ...onField(A()), history: ['parry', 'attack', 'attack'] }, onField(B()));
    expect(hits(play(s3, 'attack', 'attack').events)[0]!.damage).toBe(28);
    // Changer de posture remet l'élan à zéro.
    const s4 = duelOf({ ...onField(A()), history: ['parry', 'parry'] }, onField(B()));
    expect(hits(play(s4, 'attack', 'attack').events)[0]!.damage).toBe(40);
  });
  it('relève : la carte revient en main avec ses PV, la remplaçante est posée (coût + 1)', () => {
    const fresh = card({ cost: 2 });
    const hurt = A();
    const s = duelOf(
      { field: { unit: unit(hurt, 12), position: 'parry' }, hand: [unit(fresh)], energy: 4 },
      onField(B()),
    );
    const uid = s.sides[0].hand[0]!.uid;
    const { state: next, events } = resolveTurn(
      s,
      [{ play: uid, retreat: true, position: 'parry' }, { position: 'parry' }],
      R,
    );
    expect(events[0]).toMatchObject({ type: 'retreat', side: 0 });
    expect(next.sides[0].field?.unit.card.cardId).toBe(fresh.cardId);
    expect(next.sides[0].hand.find((u) => u.card.cardId === hurt.cardId)?.hp).toBe(12);
    // 4 − (2 + 1) + 1 (parade contre parade) + 2 (tour suivant).
    expect(next.sides[0].energy).toBe(4);
  });
  it('relève trop chère : ignorée, la carte reste en jeu', () => {
    const s = duelOf({ ...onField(A()), hand: [unit(card({ cost: 4 }))], energy: 4 }, onField(B()));
    const uid = s.sides[0].hand[0]!.uid;
    const { events } = resolveTurn(
      s,
      [{ play: uid, retreat: true, position: 'parry' }, { position: 'parry' }],
      R,
    );
    expect(events.some((e) => e.type === 'retreat')).toBe(false);
  });
  it('mort subite : +20 % par tour à partir du tour 12', () => {
    expect(suddenDeath(11, R)).toBe(1);
    expect(suddenDeath(12, R)).toBeCloseTo(1.2);
    expect(suddenDeath(15, R)).toBeCloseTo(1.8);
    const s = duelOf(onField(A()), onField(B()), 12);
    expect(hits(play(s, 'attack', 'attack').events)[0]!.damage).toBe(48);
  });
  it('sans carte adverse en jeu : l’attaque fait défausser 1 carte, la charge 2, la parade rien', () => {
    const empty = () => ({ hand: [], energy: 0 });
    let r = resolveTurn(duelOf(onField(A()), empty()), [{ position: 'attack' }, null], R);
    expect(r.events.filter((e) => e.type === 'discard')).toHaveLength(1);
    r = resolveTurn(
      duelOf({ ...onField(A()), energy: 2 }, empty()),
      [{ position: 'charge' }, null],
      R,
    );
    expect(r.events.filter((e) => e.type === 'discard')).toHaveLength(2);
    r = resolveTurn(duelOf(onField(A()), empty()), [{ position: 'parry' }, null], R);
    expect(r.events.filter((e) => e.type === 'discard')).toHaveLength(0);
  });
});

describe('duel : un tour', () => {
  it('poser paie l’énergie et pioche une carte ; l’énergie remonte de 2, plafonnée à 10', () => {
    const c = card({ cost: 2 });
    const s = state({ hand: [unit(c)], energy: 2 }, { energy: 10 });
    const playUid = s.sides[0].hand[0]!.uid;
    const { state: next } = resolveTurn(
      s,
      [{ play: playUid, position: 'attack' }, { position: 'attack' }],
      R,
    );
    expect(next.sides[0].field?.unit.card.cardId).toBe(c.cardId);
    expect(next.sides[0].hand).toHaveLength(1);
    expect(next.sides[0].deck).toHaveLength(2);
    expect(next.sides[0].energy).toBe(2);
    expect(next.sides[1].energy).toBe(10);
  });
  it('ne modifie pas l’état reçu', () => {
    const s = state({}, {});
    const before = JSON.stringify(s);
    resolveTurn(s, [null, null], R);
    expect(JSON.stringify(s)).toBe(before);
  });
  it('ancien duel (v1) : la « défense » se lit comme une parade', () => {
    expect(normalizePosition('defense')).toBe('parry');
    const s = duelOf(onField(A()), { field: { unit: unit(B()), position: 'defense' as Position } });
    expect(playerView(s, 0).opponent.field?.position).toBe('parry');
  });
});

describe('duel : choix par défaut et triche', () => {
  it('temps écoulé : la carte en jeu garde sa posture (charge → parade), sinon la moins chère en parade', () => {
    const cheap = card({ cost: 1 });
    const s = state({ hand: [unit(card({ cost: 2 })), unit(cheap)] }, onField(card(), 'charge'));
    expect(defaultChoice(s, 0)).toEqual({ play: s.sides[0].hand[1]!.uid, position: 'parry' });
    expect(defaultChoice(s, 1)).toEqual({ position: 'parry' });
  });
  it('une carte hors de la main ou trop chère n’est jamais posée', () => {
    const pricey = card({ cost: 5 });
    const s = state({ hand: [unit(pricey), unit(card({ cost: 1 }))], energy: 2 }, {});
    const { state: next } = resolveTurn(
      s,
      [
        { play: s.sides[0].hand[0]!.uid, position: 'attack' },
        { play: 999_999, position: 'parry' },
      ],
      R,
    );
    expect(next.sides[0].field?.unit.card.cost).toBe(1);
    expect(next.sides[0].field?.position).toBe('attack');
  });
  it('la vue d’un joueur ne montre jamais la main adverse, mais ses postures et les KO', () => {
    const s = state({ destroyed: 2 }, { hand: [unit(card({ atk: 77 }))], history: ['charge'] });
    const v = playerView(s, 0);
    expect(v.opponent.hand).toBe(1);
    expect(v.opponent.history).toEqual(['charge']);
    expect(v.opponent.ko).toBe(2);
    expect(JSON.stringify(v.opponent)).not.toContain('"atk":77');
  });
});

describe('duel : fin', () => {
  it('5 KO infligés : victoire', () => {
    const s = duelOf(onField(card({ atk: 99, spd: 99 })), {
      ...onField(card({ hp: 10 })),
      destroyed: 4,
    });
    const { state: next, events } = play(s, 'attack', 'attack');
    expect(next.over).toEqual({ winner: 0, reason: 'ko' });
    expect(events.at(-1)).toEqual({ type: 'end', winner: 0, reason: 'ko' });
  });
  it('plus aucune carte : défaite', () => {
    const a = card({ atk: 99, spd: 99 });
    const s = state(onField(a), { ...onField(card({ hp: 10 })), hand: [], deck: [] });
    const { state: next } = play(s, 'attack', 'attack');
    expect(next.over).toEqual({ winner: 0, reason: 'out_of_cards' });
  });
  it('pas de fatigue : aucune carte défaussée en début de tour', () => {
    const s = state(onField(card(), 'parry'), onField(card(), 'parry'), 15);
    const { events } = play(s, 'parry', 'parry');
    expect(events.filter((e) => e.type === 'discard')).toHaveLength(0);
  });
  it('après le dernier tour : le moins de KO subis, puis la plus grande part de PV, sinon nul', () => {
    const at = (hp: number) => ({
      field: { unit: unit(card({ hp: 99 }), hp), position: 'parry' as const },
    });
    let r = play(state({ ...at(50) }, { ...at(50), destroyed: 1 }, R.maxTurns), 'parry', 'parry');
    expect(r.state.over).toEqual({ winner: 0, reason: 'turn_limit' });
    r = play(state(at(40), at(50), R.maxTurns), 'parry', 'parry');
    expect(r.state.over).toEqual({ winner: 1, reason: 'turn_limit' });
    const twin = state({}, {}, R.maxTurns);
    twin.sides[1] = structuredClone(twin.sides[0]);
    r = play(twin, 'parry', 'parry');
    expect(r.state.over).toEqual({ winner: null, reason: 'turn_limit' });
  });
});

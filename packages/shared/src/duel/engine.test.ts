import { describe, expect, it } from 'vitest';
import type { Family } from '../constants';
import {
  DUEL_RULES_DEFAULTS as R,
  damage,
  deckIssues,
  defaultChoice,
  newDuel,
  playerView,
  resolveTurn,
  type DuelCard,
  type DuelSide,
  type DuelState,
  type DuelUnit,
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
const onField = (c: DuelCard, position: 'attack' | 'defense' = 'attack', hp?: number) => ({
  field: { unit: unit(c, hp), position },
});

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

describe('duel : un tour', () => {
  it('poser paie l’énergie et pioche une carte ; l’énergie remonte de 2, plafonnée à 10', () => {
    const c = card({ cost: 2 });
    const s = state({ hand: [unit(c)], energy: 2 }, { energy: 10 });
    const play = s.sides[0].hand[0]!.uid;
    const { state: next } = resolveTurn(
      s,
      [{ play, position: 'defense' }, { position: 'defense' }],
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
  it('attaque contre attaque : la plus rapide frappe d’abord, la détruite ne riposte pas', () => {
    const fast = card({ atk: 80, spd: 90 });
    const slow = card({ atk: 80, def: 20, hp: 50, spd: 10 });
    const s = state(onField(fast), onField(slow));
    const { state: next, events } = resolveTurn(
      s,
      [{ position: 'attack' }, { position: 'attack' }],
      R,
    );
    expect(events.filter((e) => e.type === 'hit')).toEqual([
      { type: 'hit', from: 0, damage: 70, familyBonus: false, riposte: false },
    ]);
    expect(next.sides[1].field).toBeNull();
    expect(next.sides[1].destroyed).toBe(1);
  });
  it('la carte qui survit riposte, et reste en jeu avec ses PV abîmés', () => {
    const a = card({ atk: 30, spd: 90, hp: 60 });
    const b = card({ atk: 40, def: 20, hp: 99, spd: 10 });
    const { state: next, events } = resolveTurn(
      state(onField(a), onField(b)),
      [{ position: 'attack' }, { position: 'attack' }],
      R,
    );
    expect(
      events.filter((e) => e.type === 'hit').map((e) => e.type === 'hit' && e.riposte),
    ).toEqual([false, true]);
    expect(next.sides[1].field?.unit.hp).toBe(99 - 20);
    expect(next.sides[0].field?.unit.hp).toBe(60 - 30);
  });
  it('même vitesse : les deux frappent en même temps', () => {
    const a = card({ atk: 99, spd: 50, hp: 10 });
    const b = card({ atk: 99, spd: 50, hp: 10 });
    const { state: next } = resolveTurn(
      state(onField(a), onField(b)),
      [{ position: 'attack' }, { position: 'attack' }],
      R,
    );
    expect(next.sides[0].field).toBeNull();
    expect(next.sides[1].field).toBeNull();
  });
  it('attaque contre défense : dégâts réduits (ATK − DEF), pas de riposte ; défense contre défense : rien', () => {
    const a = card({ atk: 60 });
    const b = card({ atk: 99, def: 40, hp: 99 });
    let r = resolveTurn(
      state(onField(a), onField(b)),
      [{ position: 'attack' }, { position: 'defense' }],
      R,
    );
    expect(r.events.filter((e) => e.type === 'hit')).toEqual([
      { type: 'hit', from: 0, damage: 20, familyBonus: false, riposte: false },
    ]);
    expect(r.state.sides[0].field?.unit.hp).toBe(a.hp);
    r = resolveTurn(
      state(onField(a), onField(b)),
      [{ position: 'defense' }, { position: 'defense' }],
      R,
    );
    expect(r.events.some((e) => e.type === 'hit')).toBe(false);
  });
  it('dégâts : 5 au minimum, +20 % contre la famille suivante de la roue', () => {
    const weak = card({ atk: 10 });
    const wall = card({ def: 99 });
    expect(damage(weak, wall, 'defense', R)).toEqual({ damage: 5, familyBonus: false });
    const action = card({ atk: 60, family: 'action' });
    const strat = card({ def: 20, family: 'strategie' as Family });
    expect(damage(action, strat, 'attack', R)).toEqual({ damage: 60, familyBonus: true });
    expect(damage(strat, action, 'attack', R).familyBonus).toBe(false);
  });
  it('attaquer un joueur sans carte en jeu lui fait défausser le dessus de son deck', () => {
    const big = card({ cost: 6 });
    const s = state(onField(card()), { hand: [unit(big)], energy: 2 });
    const top = s.sides[1].deck[0]!.uid;
    const { state: next, events } = resolveTurn(s, [{ position: 'attack' }, null], R);
    expect(events).toContainEqual({ type: 'pass', side: 1 });
    expect(events).toContainEqual({ type: 'discard', side: 1, reason: 'undefended', uid: top });
    expect(next.sides[1].deck).toHaveLength(2);
  });
});

describe('duel : choix par défaut et triche', () => {
  it('temps écoulé : la carte en jeu garde sa position, sinon la moins chère en défense', () => {
    const cheap = card({ cost: 1 });
    const s = state({ hand: [unit(card({ cost: 2 })), unit(cheap)] }, onField(card(), 'attack'));
    expect(defaultChoice(s, 0)).toEqual({ play: s.sides[0].hand[1]!.uid, position: 'defense' });
    expect(defaultChoice(s, 1)).toEqual({ position: 'attack' });
  });
  it('une carte hors de la main ou trop chère n’est jamais posée', () => {
    const pricey = card({ cost: 5 });
    const s = state({ hand: [unit(pricey), unit(card({ cost: 1 }))], energy: 2 }, {});
    const { state: next } = resolveTurn(
      s,
      [
        { play: s.sides[0].hand[0]!.uid, position: 'attack' },
        { play: 999_999, position: 'defense' },
      ],
      R,
    );
    expect(next.sides[0].field?.unit.card.cost).toBe(1);
    expect(next.sides[0].field?.position).toBe('attack');
  });
  it('la vue d’un joueur ne montre jamais la main adverse', () => {
    const s = state({}, { hand: [unit(card({ atk: 77 }))] });
    const v = playerView(s, 0);
    expect(v.opponent.hand).toBe(1);
    expect(JSON.stringify(v.opponent)).not.toContain('"atk":77');
  });
});

describe('duel : fin', () => {
  it('fatigue (à partir du tour fatigueFromTurn) : chacun défausse le dessus de son deck', () => {
    const s = state(
      { field: { unit: unit(card()), position: 'defense' } },
      { field: { unit: unit(card()), position: 'defense' } },
      9,
    );
    const { state: next, events } = resolveTurn(s, [null, null], R);
    expect(next.turn).toBe(10);
    expect(events.filter((e) => e.type === 'discard' && e.reason === 'fatigue')).toHaveLength(2);
    expect(next.sides[0].deck).toHaveLength(2);
  });
  it('plus aucune carte : défaite', () => {
    const a = card({ atk: 99, spd: 99 });
    const s = state(onField(a), { ...onField(card({ hp: 10 })), hand: [], deck: [] });
    const { state: next, events } = resolveTurn(
      s,
      [{ position: 'attack' }, { position: 'attack' }],
      R,
    );
    expect(next.over).toEqual({ winner: 0, reason: 'out_of_cards' });
    expect(events.at(-1)).toEqual({ type: 'end', winner: 0, reason: 'out_of_cards' });
  });
  it('après le dernier tour : le plus de cartes, puis le plus de PV, sinon match nul', () => {
    const def = (hp: number) => ({
      field: { unit: unit(card({ hp: 99 }), hp), position: 'defense' as const },
    });
    let r = resolveTurn(
      state({ ...def(50) }, { ...def(50), deck: [] }, R.maxTurns),
      [null, null],
      R,
    );
    expect(r.state.over).toEqual({ winner: 0, reason: 'turn_limit' });
    r = resolveTurn(state(def(40), def(50), R.maxTurns), [null, null], R);
    expect(r.state.over).toEqual({ winner: 1, reason: 'turn_limit' });
    const twin = state({}, {}, R.maxTurns);
    twin.sides[1] = structuredClone(twin.sides[0]);
    r = resolveTurn(twin, [{ position: 'defense' }, { position: 'defense' }], R);
    expect(r.state.over).toEqual({ winner: null, reason: 'turn_limit' });
  });
});

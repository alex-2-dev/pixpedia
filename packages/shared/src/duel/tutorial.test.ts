import { describe, expect, it } from 'vitest';
import { DUEL_RULES_DEFAULTS as R, newDuel, resolveTurn, type DuelEvent } from './engine';
import { eloDelta, rankOf } from './ranking';
import {
  TUTORIAL_BOT_CHOICES,
  TUTORIAL_DECKS,
  TUTORIAL_PLAYER_CHOICES,
  TUTORIAL_STEPS,
} from './tutorial';

describe('tutoriel du duel', () => {
  it('le scénario montre chaque règle, puis le joueur gagne au tour 10', () => {
    let state = newDuel([TUTORIAL_DECKS.player, TUTORIAL_DECKS.bot], R, () => 0.999_999);
    expect(state.sides[0].hand.map((u) => u.uid)).toEqual([1, 2, 3, 4]);
    const turns: DuelEvent[][] = [];
    for (let t = 0; t < 10 && !state.over; t++) {
      const r = resolveTurn(state, [TUTORIAL_PLAYER_CHOICES[t]!, TUTORIAL_BOT_CHOICES[t]!], R);
      turns.push(r.events);
      state = r.state;
    }
    const hits = (t: number) => turns[t - 1]!.filter((e) => e.type === 'hit');
    // 1 : Éclair plus rapide détruit la Tortue, sans riposte.
    expect(hits(1)).toHaveLength(1);
    expect(turns[0]).toContainEqual({ type: 'destroyed', side: 1, uid: 8 });
    // 2 : attaque contre défense, pas de riposte.
    expect(hits(2)).toEqual([
      { type: 'hit', from: 0, damage: 30, familyBonus: false, riposte: false },
    ]);
    // 3 : défense contre défense, rien.
    expect(hits(3)).toEqual([]);
    // 4 : Éclair encaisse et survit.
    expect(hits(4)).toEqual([
      { type: 'hit', from: 1, damage: 10, familyBonus: false, riposte: false },
    ]);
    // 6 : bonus de famille sur le Colosse, puis Éclair tombe à la riposte.
    expect(hits(6)[0]).toMatchObject({ from: 0, familyBonus: true });
    expect(turns[5]).toContainEqual({ type: 'destroyed', side: 0, uid: 1 });
    // 7 : le Géant est posé avec l'énergie gardée.
    expect(turns[6]).toContainEqual({ type: 'pose', side: 0, uid: 4, cardId: -4 });
    // 10 : la fatigue tombe à l'ouverture du tour 10 (événements de fin du tour 9), puis victoire.
    expect(turns[8]!.some((e) => e.type === 'discard' && e.reason === 'fatigue')).toBe(true);
    expect(state.over).toEqual({ winner: 0, reason: 'out_of_cards' });
    expect(state.turn).toBe(10);
  });
  it('dix étapes, dans l’ordre des tours', () => {
    expect(TUTORIAL_STEPS).toHaveLength(10);
    const turns = TUTORIAL_STEPS.map((s) => s.turn);
    expect([...turns].sort((a, b) => a - b)).toEqual(turns);
  });
});

describe('classement de duel', () => {
  it('Elo : +16 entre égaux, moins contre un plus faible, nul à zéro entre égaux', () => {
    expect(eloDelta(1000, 1000, 1, 32)).toBe(16);
    expect(eloDelta(1000, 1000, 0, 32)).toBe(-16);
    expect(eloDelta(1000, 1000, 0.5, 32)).toBe(0);
    expect(eloDelta(1400, 1000, 1, 32)).toBeLessThan(4);
  });
  it('rang : le plus haut palier atteint', () => {
    const ranks = [
      { key: 'bronze', label: 'Bronze', min: 0 },
      { key: 'gold', label: 'Or', min: 1250 },
    ];
    expect(rankOf(900, ranks).key).toBe('bronze');
    expect(rankOf(1300, ranks).label).toBe('Or');
  });
});

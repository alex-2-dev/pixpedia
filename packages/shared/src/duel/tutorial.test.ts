import { describe, expect, it } from 'vitest';
import { newDuel, resolveTurn, type DuelEvent } from './engine';
import { duelSeasonReward, eloDelta, rankOf, softResetRating } from './ranking';
import {
  TUTORIAL_BOT_CHOICES,
  TUTORIAL_DECKS,
  TUTORIAL_PLAYER_CHOICES,
  TUTORIAL_RULES as R,
  TUTORIAL_STEPS,
} from './tutorial';

describe('tutoriel du duel', () => {
  it('le scénario montre chaque règle, puis le joueur gagne au tour 5 (4 KO)', () => {
    let state = newDuel([TUTORIAL_DECKS.player, TUTORIAL_DECKS.bot], R, () => 0.999_999);
    expect(state.sides[0].hand.map((u) => u.uid)).toEqual([1, 2, 3, 4]);
    const turns: DuelEvent[][] = [];
    for (let t = 0; t < TUTORIAL_PLAYER_CHOICES.length && !state.over; t++) {
      const r = resolveTurn(state, [TUTORIAL_PLAYER_CHOICES[t]!, TUTORIAL_BOT_CHOICES[t]!], R);
      turns.push(r.events);
      state = r.state;
    }
    const clash = (t: number) => turns[t - 1]!.find((e) => e.type === 'clash');
    const hits = (t: number) => turns[t - 1]!.filter((e) => e.type === 'hit');
    // 1 : attaque contre charge, interrompue, bonus de famille, KO.
    expect(clash(1)).toMatchObject({ positions: ['attack', 'charge'], winner: 0 });
    expect(hits(1)).toMatchObject([{ from: 0, kind: 'interrupt', familyBonus: true }]);
    expect(turns[0]).toContainEqual({ type: 'destroyed', side: 1, uid: 11 });
    // 2 : attaque contre parade : à peine, et riposte.
    expect(clash(2)).toMatchObject({ positions: ['attack', 'parry'], winner: 1 });
    expect(hits(2)).toMatchObject([
      { from: 0, kind: 'attack' },
      { from: 1, kind: 'riposte' },
    ]);
    // 3 : charge contre parade : garde brisée, KO.
    expect(clash(3)).toMatchObject({ positions: ['charge', 'parry'], winner: 0 });
    expect(turns[2]).toContainEqual({ type: 'destroyed', side: 1, uid: 8 });
    // 4 : parade contre attaque : riposte, KO.
    expect(clash(4)).toMatchObject({ positions: ['parry', 'attack'], winner: 0 });
    expect(turns[3]).toContainEqual({ type: 'destroyed', side: 1, uid: 9 });
    // 5 : relève de Rock Band 3 (abîmé, revient en main), James Bond pare avec élan, 4ᵉ KO.
    expect(turns[4]).toContainEqual({ type: 'retreat', side: 0, uid: 1 });
    expect(turns[4]).toContainEqual({
      type: 'position',
      side: 0,
      position: 'parry',
      momentum: 0.85,
    });
    expect(turns[4]).toContainEqual({ type: 'destroyed', side: 1, uid: 12 });
    expect(state.over).toEqual({ winner: 0, reason: 'ko' });
    expect(state.turn).toBe(5);
    // Le joueur ne perd jamais de carte pendant le tutoriel.
    expect(state.sides[0].destroyed).toBe(0);
  });
  it('huit étapes, dans l’ordre des tours, sur les tours du scénario', () => {
    expect(TUTORIAL_STEPS).toHaveLength(8);
    const turns = TUTORIAL_STEPS.map((s) => s.turn);
    expect([...turns].sort((a, b) => a - b)).toEqual(turns);
    expect(Math.max(...turns)).toBeLessThanOrEqual(TUTORIAL_PLAYER_CHOICES.length);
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

describe('saison de combat', () => {
  const ranks = [
    { key: 'bronze', label: 'Bronze', min: 0 },
    { key: 'gold', label: 'Or', min: 1250 },
    { key: 'legend', label: 'Légende', min: 1800 },
  ];
  it('retour partiel : à mi-chemin du départ, dans les deux sens', () => {
    expect(softResetRating(null, 1000, 0.5)).toBe(1000);
    expect(softResetRating(1400, 1000, 0.5)).toBe(1200);
    expect(softResetRating(800, 1000, 0.5)).toBe(900);
  });
  it('récompense du meilleur rang atteint, rien sans palier récompensé', () => {
    const rewards = [
      { rank: 'gold', cosmetics: ['badge'], title: null },
      { rank: 'legend', cosmetics: ['badge', 'frame'], title: 'Légende {season}' },
    ];
    expect(duelSeasonReward(1900, ranks, rewards)?.rank).toBe('legend');
    expect(duelSeasonReward(1300, ranks, rewards)?.rank).toBe('gold');
    expect(duelSeasonReward(1000, ranks, rewards)).toBeNull();
  });
});

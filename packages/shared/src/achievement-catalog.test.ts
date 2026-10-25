import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENT_CATEGORIES,
  SPECIAL_ACHIEVEMENTS,
  newSpecialAchievements,
  specialKey,
  specialView,
  type SpecialStats,
} from './achievement-catalog';
import { ECONOMY_DEFAULTS } from './economy';

const zero = Object.fromEntries(
  SPECIAL_ACHIEVEMENTS.map((a) => [a.stat, 0]),
) as unknown as SpecialStats;

describe('catalogue des succès (D2)', () => {
  it('au moins 40 succès avec les paliers, 5 secrets, toutes les catégories', () => {
    const tiers = Object.values(ECONOMY_DEFAULTS.achievements).reduce((n, t) => n + t.length, 0);
    expect(tiers + SPECIAL_ACHIEVEMENTS.length).toBeGreaterThanOrEqual(40);
    expect(SPECIAL_ACHIEVEMENTS.filter((a) => a.secret)).toHaveLength(5);
    expect(new Set(SPECIAL_ACHIEVEMENTS.map((a) => a.category))).toEqual(
      new Set(ACHIEVEMENT_CATEGORIES),
    );
    expect(new Set(SPECIAL_ACHIEVEMENTS.map((a) => a.code)).size).toBe(SPECIAL_ACHIEVEMENTS.length);
  });
  it('atteints une fois ; ceux de saison, une fois par saison', () => {
    const stats = { ...zero, boss: 1, passDone: 1, cards: 10 };
    expect(newSpecialAchievements(stats, new Set(), 1).map((a) => a.code)).toEqual([
      'first_boss',
      'season_pass',
    ]);
    const have = new Set([`${specialKey('first_boss')}:0`, `${specialKey('season_pass')}:1`]);
    expect(newSpecialAchievements(stats, have, 1)).toEqual([]);
    expect(newSpecialAchievements(stats, have, 2).map((a) => a.code)).toEqual(['season_pass']);
    // Hors saison : pas de succès de saison.
    expect(newSpecialAchievements(stats, new Set(), null).map((a) => a.code)).toEqual([
      'first_boss',
    ]);
  });
  it('un secret reste caché tant qu’il n’est pas débloqué', () => {
    const pong = SPECIAL_ACHIEVEMENTS.find((a) => a.code === 'own_pong')!;
    expect(specialView(pong, 0, false)).toMatchObject({
      title: '???',
      reward: null,
      progress: null,
    });
    expect(specialView(pong, 1, true)).toMatchObject({ title: 'Aux origines', done: true });
  });
  it('éclats réglables dans economy_config', () => {
    expect(ECONOMY_DEFAULTS['achievements.specialShards'].first_boss).toBe(20);
  });
});

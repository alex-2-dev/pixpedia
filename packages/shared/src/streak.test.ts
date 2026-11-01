import { describe, expect, it } from 'vitest';
import { STREAK_DEFAULTS, loginStreak, streakReward } from './streak';

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `2026-11-${String(from + i).padStart(2, '0')}`);

describe('série de connexion (01/11)', () => {
  it('compte les jours d’affilée jusqu’à aujourd’hui', () => {
    expect(loginStreak(range(1, 5), '2026-11-05')).toBe(5);
    expect(loginStreak(range(1, 4), '2026-11-05')).toBe(0);
  });
  it('un jour manqué est pardonné une fois par tranche de 7 jours', () => {
    // 1 → 3 puis 5 → 12 : le 4 est pardonné.
    const days = [...range(1, 3), ...range(5, 12)];
    expect(loginStreak(days, '2026-11-12')).toBe(11);
    // Deux trous rapprochés : le second casse la série.
    const two = [...range(1, 3), ...range(5, 6), ...range(8, 10)];
    expect(loginStreak(two, '2026-11-10')).toBe(5);
    // Deux jours d'affilée manqués : pas de pardon.
    expect(loginStreak([...range(1, 3), ...range(6, 8)], '2026-11-08')).toBe(3);
  });
  it('cadeaux du cycle de 30 jours, et le prochain à venir', () => {
    expect(streakReward(STREAK_DEFAULTS, 7).today).toMatchObject({ seasonPacks: 1 });
    expect(streakReward(STREAK_DEFAULTS, 5)).toMatchObject({ today: null, inDays: 2 });
    expect(streakReward(STREAK_DEFAULTS, 30).today).toMatchObject({ shards: 100, seasonPacks: 2 });
    // Jour 37 = jour 7 du cycle suivant.
    expect(streakReward(STREAK_DEFAULTS, 37).today).toMatchObject({ seasonPacks: 1 });
    expect(streakReward(STREAK_DEFAULTS, 30)).toMatchObject({ inDays: 3 });
  });
});

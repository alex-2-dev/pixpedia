import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import { PRESS_START_RULES, generateBestOfSet, type SetCandidate } from './season-set';

/** 2 000 jeux de 1980 à 2025, scores croissants avec l'année (les récents dominent). */
const candidates: SetCandidate[] = Array.from({ length: 2000 }, (_, i) => ({
  cardId: i + 1,
  year: 1980 + (i % 46),
  score: 10 + (i % 46) + i / 1000,
  franchiseId: i % 7 === 0 ? 1 : null,
}));

describe('generateBestOfSet', () => {
  const set = generateBestOfSet(
    candidates,
    PRESS_START_RULES,
    ECONOMY_DEFAULTS['seasonSet.distribution'],
  );

  it('respecte la taille et la répartition par rareté', () => {
    expect(set).toHaveLength(328);
    const count = (r: string) => set.filter((e) => e.rarity === r).length;
    expect([
      count('hof'),
      count('final'),
      count('boss'),
      count('combo'),
      count('bonus'),
      count('starter'),
    ]).toEqual([8, 20, 40, 70, 90, 100]);
    expect(new Set(set.map((e) => e.cardId)).size).toBe(328);
    expect(set.map((e) => e.number)).toEqual(Array.from({ length: 328 }, (_, i) => i + 1));
  });

  it('applique les quotas par époque, même quand les jeux récents ont de meilleurs scores', () => {
    const byEra = (label: string) => set.filter((e) => e.era === label).length;
    expect(PRESS_START_RULES.eras.map((e) => byEra(e.label))).toEqual([30, 70, 80, 100, 48]);
  });

  it('donne des raretés hautes à chaque époque', () => {
    for (const era of PRESS_START_RULES.eras) {
      expect(
        set.some((e) => e.era === era.label && (e.rarity === 'hof' || e.rarity === 'final')),
      ).toBe(true);
    }
  });

  it('limite chaque franchise', () => {
    const franchise = new Set(candidates.filter((c) => c.franchiseId === 1).map((c) => c.cardId));
    expect(set.filter((e) => franchise.has(e.cardId)).length).toBeLessThanOrEqual(2);
  });
});

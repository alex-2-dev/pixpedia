import { describe, expect, it } from 'vitest';
import { averageOdds, dropStats } from './drop-stats';

describe('taux de drop d’un joueur (dashboard)', () => {
  it('part réelle par rareté et taux attendu de la famille de packs', () => {
    const odds = averageOdds([
      { starter: 60, bonus: 40 },
      { starter: 40, bonus: 50, combo: 10 },
    ]);
    expect(odds).toMatchObject({ starter: 50, bonus: 45, combo: 5, hof: 0 });
    const s = dropStats(
      [
        { category: 'standard', rarity: 'starter', n: 6 },
        { category: 'standard', rarity: 'bonus', n: 3 },
        { category: 'standard', rarity: 'hof', n: 1 },
        { category: 'combat', rarity: 'combo', n: 5 },
      ],
      { standard: odds },
    );
    expect(s.map((c) => [c.category, c.total])).toEqual([
      ['standard', 10],
      ['combat', 5],
    ]);
    expect(s[0]!.rarities.find((r) => r.rarity === 'hof')).toEqual({
      rarity: 'hof',
      n: 1,
      pct: 10,
      expected: 0,
    });
    expect(s[1]!.rarities.find((r) => r.rarity === 'combo')).toMatchObject({
      pct: 100,
      expected: null,
    });
  });
});

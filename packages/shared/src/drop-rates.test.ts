import { describe, expect, it } from 'vitest';
import { dropRatesReport } from './drop-rates';
import { ECONOMY_DEFAULTS } from './economy';

const rule = ECONOMY_DEFAULTS['drops.alert'];
const exp = (n: number) => ({
  starter: 0.55 * n,
  bonus: 0.28 * n,
  combo: 0.12 * n,
  boss: 0.04 * n,
  final: 0.009 * n,
  hof: 0.001 * n,
});

describe('taux de drop du dashboard', () => {
  it('conforme : pas d’alerte, écarts en points', () => {
    const { rows, alerts } = dropRatesReport(
      [
        {
          category: 'classique',
          packs: 20000,
          ruled: 3,
          versions: 1,
          observed: {
            starter: 55010,
            bonus: 27990,
            combo: 12000,
            boss: 4000,
            final: 900,
            hof: 100,
          },
          expected: exp(100000),
        },
      ],
      rule,
    );
    expect(alerts).toBe(0);
    expect(rows[0]!.cards).toBe(100000);
    expect(rows[0]!.rarities[0]!.gapPoints).toBeCloseTo(0.01, 9);
    expect(rows[0]!.chi2.p).toBeGreaterThan(0.5);
  });

  it('écart réel et au-dessus du seuil : alerte', () => {
    const { rows, alerts } = dropRatesReport(
      [
        {
          category: 'classique',
          packs: 20000,
          ruled: 0,
          versions: 1,
          // 1 point de Starter en trop, pris aux Bonus.
          observed: {
            starter: 56000,
            bonus: 27000,
            combo: 12000,
            boss: 4000,
            final: 900,
            hof: 100,
          },
          expected: exp(100000),
        },
      ],
      rule,
    );
    expect(alerts).toBe(1);
    expect(rows[0]!.maxGap).toBeCloseTo(1, 9);
  });

  it('gros écart sur trop peu de cartes : pas d’alerte (bruit)', () => {
    const { alerts } = dropRatesReport(
      [
        {
          category: 'combat',
          packs: 20,
          ruled: 0,
          versions: 1,
          observed: { starter: 70, bonus: 20, combo: 10 },
          expected: exp(100),
        },
      ],
      rule,
    );
    expect(alerts).toBe(0);
  });
});

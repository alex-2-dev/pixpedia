import { describe, expect, it } from 'vitest';
import { discountedCost, shopRotation } from './shop';

const PACKS = ['decade', 'genre', 'theme', 'platform', 'franchise', 'developer'].flatMap((c) =>
  Array.from({ length: 10 }, (_, i) => ({ code: `${c}-${i}`, category: c })),
);
const RULES = { weekly: 12, daily: 3, minDiscount: 5, maxDiscount: 50 };

describe('boutique en rotation (refonte du 01/11)', () => {
  it('12 packs de la semaine, deux par rayon, stables pour toute la semaine', () => {
    const a = shopRotation(PACKS, '2026-11-02', '2026-11-03', RULES);
    expect(a.weekly).toHaveLength(12);
    const aisles = a.weekly.map((c) => c.split('-')[0]);
    for (const c of new Set(PACKS.map((p) => p.category))) {
      expect(aisles.filter((x) => x === c)).toHaveLength(2);
    }
    // Un autre jour de la même semaine : mêmes packs de la semaine.
    expect(shopRotation(PACKS, '2026-11-02', '2026-11-05', RULES).weekly).toEqual(a.weekly);
    // La semaine suivante : autre sélection.
    expect(shopRotation(PACKS, '2026-11-09', '2026-11-09', RULES).weekly).not.toEqual(a.weekly);
  });
  it('3 packs du jour hors sélection de la semaine, remise de 5 à 50 % par pas de 5', () => {
    const seen = new Set<number>();
    for (let d = 1; d <= 28; d++) {
      const day = `2026-11-${String(d).padStart(2, '0')}`;
      const r = shopRotation(PACKS, '2026-11-02', day, RULES);
      expect(r.daily).toHaveLength(3);
      for (const x of r.daily) {
        expect(r.weekly).not.toContain(x.code);
        expect(x.discount % 5).toBe(0);
        expect(x.discount).toBeGreaterThanOrEqual(5);
        expect(x.discount).toBeLessThanOrEqual(50);
        seen.add(x.discount);
      }
    }
    expect(seen.size).toBeGreaterThan(4);
  });
  it('prix remisé arrondi, 1 éclat au moins', () => {
    expect(discountedCost(150, 50)).toBe(75);
    expect(discountedCost(75, 35)).toBe(49);
    expect(discountedCost(1, 50)).toBe(1);
  });
});

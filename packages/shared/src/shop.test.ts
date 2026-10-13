import { describe, expect, it } from 'vitest';
import { featuredPacks, shopWeek, thematicPackCost } from './shop';

describe('boutique', () => {
  it('prix selon la taille du set (option B)', () => {
    expect(thematicPackCost(30)).toBe(150);
    expect(thematicPackCost(199)).toBe(150);
    expect(thematicPackCost(200)).toBe(100);
    expect(thematicPackCost(1000)).toBe(100);
    expect(thematicPackCost(1001)).toBe(75);
  });

  it('« À la une » : 6 packs, stables dans la semaine, renouvelés la suivante', () => {
    const codes = Array.from({ length: 50 }, (_, i) => `p${i}`);
    const monday = shopWeek(new Date('2026-10-12T00:00:00Z'));
    expect(shopWeek(new Date('2026-10-18T23:59:00Z'))).toBe(monday);
    expect(shopWeek(new Date('2026-10-19T00:00:00Z'))).toBe(monday + 1);
    const a = featuredPacks(codes, monday);
    expect(a).toHaveLength(6);
    expect(new Set(a).size).toBe(6);
    expect(featuredPacks([...codes].reverse(), monday)).toEqual(a);
    expect(featuredPacks(codes, monday + 1)).not.toEqual(a);
  });
});

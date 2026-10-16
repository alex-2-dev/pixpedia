import { describe, expect, it } from 'vitest';
import { resolveCardLayers } from './card-layers';
import { effectiveRarity, parseCardVersion } from './card-version';

const seasons = [
  { seasonId: 1, rarity: 'combo' as const },
  { seasonId: 2, rarity: 'hof' as const },
];

describe('rareté effective', () => {
  it('classique : la rareté de la carte', () => {
    expect(effectiveRarity({ seasonId: null }, 'boss', seasons)).toBe('boss');
    expect(effectiveRarity({}, 'boss', seasons)).toBe('boss');
  });

  it('saison en cours : la rareté du set de la saison', () => {
    expect(effectiveRarity({ seasonId: 2 }, 'boss', seasons)).toBe('hof');
  });

  it('saison passée : sa rareté de saison, figée', () => {
    expect(effectiveRarity({ seasonId: 1 }, 'boss', seasons)).toBe('combo');
  });

  it('les calques suivent la rareté de saison (Boss classique, Combo en saison)', () => {
    const r = effectiveRarity({ seasonId: 1 }, 'boss', seasons);
    expect(resolveCardLayers(r, 'normal', 'season')).toMatchObject({
      rarityLeads: false,
      back: 'season',
    });
    // Un Combo classique Hall of Fame en saison : la rareté passe devant.
    const hof = effectiveRarity({ seasonId: 2 }, 'combo', seasons);
    expect(resolveCardLayers(hof, 'normal', 'season')).toMatchObject({
      rarityLeads: true,
      frame: 'rarity',
      back: 'hof',
    });
  });
});

describe('version de la fiche', () => {
  it('classic par défaut, code de saison sinon', () => {
    expect(parseCardVersion(null)).toBe('classic');
    expect(parseCardVersion('S1')).toBe('S1');
    expect(parseCardVersion('s1')).toBe('classic');
    expect(parseCardVersion('../x')).toBe('classic');
  });
});

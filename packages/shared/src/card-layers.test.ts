import { describe, expect, it } from 'vitest';
import { RARITY_KEYS } from './constants';
import {
  cardLayersOf,
  resolveCardLayers,
  type CardFinish,
  type CardProvenance,
} from './card-layers';

const FINISHES: CardFinish[] = ['normal', 'holo', 'fullart'];
const PROVENANCES: CardProvenance[] = ['classic', 'season', 'combat', 'arena', 'vip'];
const BOSS_PLUS = ['boss', 'final', 'hof'] as const;

describe('resolveCardLayers', () => {
  it('Boss et plus : cadre et dos de la rareté pour toutes les combinaisons', () => {
    for (const rarity of BOSS_PLUS) {
      for (const finish of FINISHES) {
        for (const provenance of PROVENANCES) {
          const l = resolveCardLayers(rarity, finish, provenance);
          expect(l.rarityLeads).toBe(true);
          expect(l.frame).toBe('rarity');
          expect(l.back).toBe(rarity);
        }
      }
    }
  });

  it('Boss et plus : l’édition s’ajoute (2ᵉ cadre, effets, badge, emblème au dos)', () => {
    expect(resolveCardLayers('final', 'normal', 'arena')).toMatchObject({
      ring: 'neon',
      backRing: 'neon',
      overlays: ['arena'],
      badges: ['arena'],
      backEmblem: 'arena',
    });
    expect(resolveCardLayers('hof', 'normal', 'vip')).toMatchObject({
      ring: 'gold',
      overlays: ['vip'],
    });
    expect(resolveCardLayers('boss', 'normal', 'combat')).toMatchObject({
      ring: 'steel',
      overlays: ['combat'],
      backEmblem: 'combat',
    });
    // Saison : sceau et bandeau seulement, pas de 2ᵉ cadre.
    expect(resolveCardLayers('boss', 'normal', 'season')).toMatchObject({
      ring: null,
      overlays: [],
      badges: ['season'],
      backEmblem: 'season',
    });
    expect(resolveCardLayers('hof', 'holo', 'classic')).toMatchObject({
      overlays: ['holo'],
      backReflection: true,
      backEmblem: 'holo',
    });
    expect(resolveCardLayers('final', 'fullart', 'classic').overlays).toEqual(['fullart']);
    expect(resolveCardLayers('boss', 'normal', 'classic')).toMatchObject({
      ring: null,
      overlays: [],
      badges: [],
      backEmblem: null,
    });
  });

  it('Starter à Combo : l’édition peut remplacer le design et le dos', () => {
    for (const rarity of ['starter', 'bonus', 'combo'] as const) {
      expect(resolveCardLayers(rarity, 'normal', 'arena')).toMatchObject({
        frame: 'arena',
        back: 'arena',
      });
      expect(resolveCardLayers(rarity, 'fullart', 'classic')).toMatchObject({
        frame: 'fullart',
        back: 'fullart',
      });
      expect(resolveCardLayers(rarity, 'normal', 'vip')).toMatchObject({
        frame: 'vip',
        back: 'vip',
      });
      expect(resolveCardLayers(rarity, 'holo', 'classic')).toMatchObject({
        frame: 'rarity',
        overlays: ['holo'],
        back: 'holo',
      });
      expect(resolveCardLayers(rarity, 'normal', 'classic').back).toBe('standard');
    }
  });

  it('toutes les combinaisons donnent un résultat (6 × 3 × 5)', () => {
    for (const rarity of RARITY_KEYS)
      for (const finish of FINISHES)
        for (const provenance of PROVENANCES)
          expect(resolveCardLayers(rarity, finish, provenance).back).toBeTruthy();
  });

  it('cardLayersOf lit la finition, la variante, la saison et le duel', () => {
    expect(cardLayersOf({ rarity: 'boss', finish: 'arena' }).ring).toBe('neon');
    expect(cardLayersOf({ rarity: 'boss', variant: 'vip' }).ring).toBe('gold');
    expect(cardLayersOf({ rarity: 'boss', season: { code: 'S1' } }).badges).toEqual(['season']);
    expect(cardLayersOf({ rarity: 'boss', combat: true }).ring).toBe('steel');
  });
});

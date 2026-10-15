import { describe, expect, it } from 'vitest';
import { FAMILY_BEATS, FAMILY_KEYS, type Family } from './constants';
import { familyDamageMultiplier, familyFromGenres } from './family';

describe('familyFromGenres', () => {
  it('associe un genre simple aux 6 familles du duel', () => {
    expect(familyFromGenres(['fighting'])).toBe('action');
    expect(familyFromGenres(['platform'])).toBe('action');
    expect(familyFromGenres(['strategy'])).toBe('strategie');
    expect(familyFromGenres(['puzzle'])).toBe('reflexion');
    expect(familyFromGenres(['shooter'])).toBe('tir');
    expect(familyFromGenres(['racing'])).toBe('course');
    expect(familyFromGenres(['sport'])).toBe('course');
    expect(familyFromGenres(['adventure'])).toBe('rpg');
    expect(familyFromGenres(['role-playing-rpg'])).toBe('rpg');
  });

  it('prend la famille majoritaire', () => {
    expect(familyFromGenres(['shooter', 'fighting', 'arcade'])).toBe('action');
    expect(familyFromGenres(['shooter', 'adventure', 'point-and-click'])).toBe('rpg');
  });

  it('départage les égalités en faveur des petites familles', () => {
    expect(familyFromGenres(['shooter', 'adventure'])).toBe('tir');
    expect(familyFromGenres(['platform', 'strategy'])).toBe('action');
    expect(familyFromGenres(['puzzle', 'shooter'])).toBe('reflexion');
    expect(familyFromGenres(['racing', 'platform'])).toBe('course');
    expect(familyFromGenres(['strategy', 'adventure'])).toBe('strategie');
  });

  it('ignore les genres inconnus et retombe sur Action', () => {
    expect(familyFromGenres(['indie'])).toBe('action');
    expect(familyFromGenres([])).toBe('action');
    expect(familyFromGenres(['indie', 'puzzle'])).toBe('reflexion');
  });
});

describe("roue d'avantage", () => {
  it('forme un cycle qui passe par les six familles', () => {
    const seen = new Set<string>();
    let f: Family = FAMILY_KEYS[0];
    for (let i = 0; i < FAMILY_KEYS.length; i++) {
      seen.add(f);
      f = FAMILY_BEATS[f];
    }
    expect(seen.size).toBe(6);
    expect(f).toBe(FAMILY_KEYS[0]);
  });

  it('Action > Stratégie > Réflexion > Tir > Course & Sport > RPG & Aventure > Action', () => {
    expect(familyDamageMultiplier('action', 'strategie')).toBe(1.2);
    expect(familyDamageMultiplier('strategie', 'reflexion')).toBe(1.2);
    expect(familyDamageMultiplier('reflexion', 'tir')).toBe(1.2);
    expect(familyDamageMultiplier('tir', 'course')).toBe(1.2);
    expect(familyDamageMultiplier('course', 'rpg')).toBe(1.2);
    expect(familyDamageMultiplier('rpg', 'action')).toBe(1.2);
  });

  it("pas de bonus sans avantage, ni dans l'autre sens", () => {
    expect(familyDamageMultiplier('strategie', 'action')).toBe(1);
    expect(familyDamageMultiplier('action', 'action')).toBe(1);
    expect(familyDamageMultiplier('action', 'reflexion')).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { FEATURE_FLAG_KEYS, isFeatureFlag, resolveFlags } from './flags';

describe('resolveFlags', () => {
  it('met tous les drapeaux à false par défaut', () => {
    const flags = resolveFlags([]);
    expect(FEATURE_FLAG_KEYS.every((k) => flags[k] === false)).toBe(true);
  });

  it('applique les drapeaux de la base et ignore les clés inconnues', () => {
    const flags = resolveFlags([
      { key: 'FEATURE_SEASONS', enabled: true },
      { key: 'FEATURE_DUEL', enabled: false },
      { key: 'FEATURE_INCONNU', enabled: true },
    ]);
    expect(flags.FEATURE_SEASONS).toBe(true);
    expect(flags.FEATURE_DUEL).toBe(false);
    expect('FEATURE_INCONNU' in flags).toBe(false);
  });
});

describe('isFeatureFlag', () => {
  it('reconnaît les drapeaux déclarés seulement', () => {
    expect(isFeatureFlag('FEATURE_ECONOMY')).toBe(true);
    expect(isFeatureFlag('toString')).toBe(false);
  });
});

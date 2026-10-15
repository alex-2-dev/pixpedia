import { describe, expect, it } from 'vitest';
import {
  ECONOMY_DEFAULTS,
  ECONOMY_KEYS,
  ECONOMY_SCHEMAS,
  parseEconomyValue,
  resolveEconomy,
  shopPackPrice,
} from './economy';
import { thematicPackCost } from './shop';

describe('ECONOMY_DEFAULTS', () => {
  it('respecte le schéma de chaque clé', () => {
    for (const key of ECONOMY_KEYS) {
      expect(ECONOMY_SCHEMAS[key].safeParse(ECONOMY_DEFAULTS[key]).success, key).toBe(true);
    }
  });

  it('reprend les valeurs de la spec', () => {
    expect(ECONOMY_DEFAULTS['classicPack.odds'].hof).toBe(0.1);
    expect(ECONOMY_DEFAULTS['recycle.weeklyCap']).toBe(700);
    expect(ECONOMY_DEFAULTS['forge.costs'].hof).toBe(6000);
    const set = Object.values(ECONOMY_DEFAULTS['seasonSet.distribution']);
    expect(set.reduce((a, b) => a + b, 0)).toBe(328);
  });
});

describe('parseEconomyValue', () => {
  it('refuse des taux dont le total ne fait pas 100 %', () => {
    const odds = { ...ECONOMY_DEFAULTS['classicPack.odds'], starter: 50 };
    const res = parseEconomyValue('classicPack.odds', odds);
    expect(res.ok).toBe(false);
  });

  it('refuse une rareté manquante ou en trop', () => {
    const rest: Partial<Record<string, number>> = { ...ECONOMY_DEFAULTS['forge.costs'] };
    delete rest.hof;
    expect(parseEconomyValue('forge.costs', rest).ok).toBe(false);
    expect(parseEconomyValue('forge.costs', { ...rest, hof: 1, vip: 2 }).ok).toBe(false);
  });

  it('refuse un nombre négatif', () => {
    expect(parseEconomyValue('recycle.weeklyCap', -1).ok).toBe(false);
  });
});

describe('resolveEconomy', () => {
  it('applique saison > global > défaut', () => {
    const { config, sources } = resolveEconomy(
      [
        { key: 'recycle.weeklyCap', value: 800, seasonId: null },
        { key: 'recycle.weeklyCap', value: 900, seasonId: 2 },
        { key: 'shop.weeklyLimit', value: 12, seasonId: null },
        { key: 'shop.weeklyLimit', value: 99, seasonId: 3 },
      ],
      2,
    );
    expect(config['recycle.weeklyCap']).toBe(900);
    expect(sources['recycle.weeklyCap']).toBe('season');
    expect(config['shop.weeklyLimit']).toBe(12);
    expect(sources['shop.weeklyLimit']).toBe('global');
    expect(sources['forge.costs']).toBe('default');
  });

  it('ignore les lignes invalides et les clés inconnues', () => {
    const { config, sources } = resolveEconomy(
      [
        { key: 'recycle.weeklyCap', value: 'beaucoup', seasonId: null },
        { key: 'cle.inconnue', value: 1, seasonId: null },
      ],
      null,
    );
    expect(config['recycle.weeklyCap']).toBe(700);
    expect(sources['recycle.weeklyCap']).toBe('default');
  });

  it('ne modifie jamais les valeurs par défaut', () => {
    const { config } = resolveEconomy([], null);
    config['forge.costs'].hof = 1;
    expect(ECONOMY_DEFAULTS['forge.costs'].hof).toBe(6000);
  });
});

describe('shopPackPrice', () => {
  it('donne les mêmes prix que la boutique actuelle avec les valeurs par défaut', () => {
    for (const n of [50, 199, 200, 1000, 1001, 5000]) {
      expect(shopPackPrice(n, ECONOMY_DEFAULTS['shop.prices'])).toBe(thematicPackCost(n));
    }
  });
});

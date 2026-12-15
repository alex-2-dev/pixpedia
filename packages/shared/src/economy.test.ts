import { describe, expect, it } from 'vitest';
import {
  ECONOMY_DEFAULTS,
  ECONOMY_KEYS,
  ECONOMY_SCHEMAS,
  parseEconomyValue,
  resolveEconomy,
  seasonTokensToShards,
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
    expect(ECONOMY_DEFAULTS['recycle.weeklyCap']).toBe(1200);
    expect(ECONOMY_DEFAULTS['forge.costs'].hof).toBe(6000);
    // Passe : 40 paliers, composition de la spec §26.8.
    const rewards = ECONOMY_DEFAULTS['pass.rewards'];
    expect(rewards).toHaveLength(ECONOMY_DEFAULTS['pass.tiers']);
    const byType = (t: string) => rewards.filter((r) => r.type === t).length;
    expect([byType('seasonPacks'), byType('tokens'), byType('pixels'), byType('shards')]).toEqual([
      8, 10, 8, 4,
    ]);
    expect(rewards[19]).toEqual({ type: 'cosmetic', kind: 'cardBack' });
    expect(rewards[39]).toEqual({ type: 'cosmetic', kind: 'title' });
    const pixels = rewards.reduce((a, r) => a + (r.type === 'pixels' ? r.amount : 0), 0);
    expect(pixels).toBeGreaterThanOrEqual(950);
    expect(pixels).toBeLessThanOrEqual(1050);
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
    expect(config['recycle.weeklyCap']).toBe(1200);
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

describe('seasonTokensToShards', () => {
  const rule = ECONOMY_DEFAULTS['seasonTokens.endConversion'];

  it('par défaut, 10 jetons = 10 éclats, sans limite', () => {
    expect(rule).toEqual({ tokens: 10, shards: 10, max: null });
    expect(seasonTokensToShards(10, rule)).toBe(10);
    expect(seasonTokensToShards(25_000, rule)).toBe(25_000);
  });

  it('perd le reste qui ne fait pas une tranche, rien sous zéro', () => {
    expect(seasonTokensToShards(19, rule)).toBe(10);
    expect(seasonTokensToShards(9, rule)).toBe(0);
    expect(seasonTokensToShards(0, rule)).toBe(0);
    expect(seasonTokensToShards(-5, rule)).toBe(0);
  });

  it('applique un autre barème et un plafond', () => {
    expect(seasonTokensToShards(100, { tokens: 10, shards: 1, max: null })).toBe(10);
    expect(seasonTokensToShards(1_000, { tokens: 1, shards: 1, max: 500 })).toBe(500);
  });

  it('refuse une tranche de 0 jeton', () => {
    expect(
      parseEconomyValue('seasonTokens.endConversion', { tokens: 0, shards: 10, max: null }).ok,
    ).toBe(false);
  });
});

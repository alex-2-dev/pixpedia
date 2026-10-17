import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import { marketFee, priceIssue, sellerGets } from './market';

const cfg = ECONOMY_DEFAULTS.market;

describe('marché', () => {
  it('taxe arrondie au supérieur, 1 éclat au moins', () => {
    expect(marketFee(cfg, 100)).toBe(8);
    expect(marketFee(cfg, 2)).toBe(1);
    expect(marketFee({ ...cfg, feePercent: 0 }, 100)).toBe(0);
    expect(sellerGets(cfg, 151)).toBe(138);
  });

  it('prix plancher par rareté et plafond', () => {
    expect(priceIssue(cfg, 'starter', 2)).toBeNull();
    expect(priceIssue(cfg, 'hof', 100)).toContain('minimum');
    expect(priceIssue(cfg, 'boss', 200000)).toContain('maximum');
    expect(priceIssue(cfg, 'bonus', 5.5)).toContain('entier');
  });
});

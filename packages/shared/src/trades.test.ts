import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import { tradeIssues, tradeOfferCopies } from './trades';

const cfg = ECONOMY_DEFAULTS.trades;
const copy = {
  quantity: 3,
  lockedQuantity: 0,
  isBound: false,
  finish: 'normal',
  forged: false,
  seasonId: null,
  eventId: null,
};

describe('échanges', () => {
  it('seulement des doublons libres, jamais le dernier exemplaire', () => {
    expect(tradeOfferCopies(copy)).toBe(2);
    expect(tradeOfferCopies({ ...copy, quantity: 1 })).toBe(0);
    expect(tradeOfferCopies({ ...copy, lockedQuantity: 2 })).toBe(0);
    expect(tradeOfferCopies({ ...copy, isBound: true })).toBe(0);
    expect(tradeOfferCopies({ ...copy, finish: 'arena' })).toBe(0);
    expect(tradeOfferCopies({ ...copy, forged: true })).toBe(0);
    expect(tradeOfferCopies({ ...copy, seasonId: 1 })).toBe(0);
    expect(tradeOfferCopies({ ...copy, finish: 'holo' })).toBe(2);
  });

  it('cartes par côté et écart de rareté', () => {
    expect(tradeIssues(cfg, ['boss'], ['final'])).toEqual([]);
    expect(tradeIssues(cfg, ['starter', 'starter', 'combo'], ['boss'])).toEqual([]);
    expect(tradeIssues(cfg, ['starter'], ['hof'])).toHaveLength(1);
    expect(tradeIssues(cfg, [], ['bonus'])).toHaveLength(1);
    expect(tradeIssues(cfg, ['bonus', 'bonus', 'bonus', 'bonus'], ['bonus'])).toHaveLength(1);
    expect(tradeIssues({ ...cfg, maxRarityGap: 0 }, ['boss'], ['final'])).toHaveLength(1);
  });
});

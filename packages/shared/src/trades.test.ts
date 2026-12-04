import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS, parseEconomyValue } from './economy';
import { tradeIssues, tradeNeedsConfirm, tradeOfferCopies } from './trades';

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

  it('confirmation renforcée dès la rareté réglée, du côté de celui qui accepte', () => {
    expect(cfg.confirmFromRarity).toBe('boss');
    expect(tradeNeedsConfirm(cfg, ['starter', 'combo'])).toBe(false);
    expect(tradeNeedsConfirm(cfg, ['starter', 'boss'])).toBe(true);
    expect(tradeNeedsConfirm(cfg, ['hof'])).toBe(true);
    expect(tradeNeedsConfirm({ ...cfg, confirmFromRarity: 'hof' }, ['final'])).toBe(false);
    expect(tradeNeedsConfirm({ ...cfg, confirmFromRarity: null }, ['hof'])).toBe(false);
  });

  it('un réglage enregistré avant la confirmation renforcée reste valable', () => {
    const old: Partial<typeof cfg> = { ...cfg };
    delete old.confirmFromRarity;
    const res = parseEconomyValue('trades', old);
    expect(res.ok && res.value.confirmFromRarity).toBe('boss');
  });
});

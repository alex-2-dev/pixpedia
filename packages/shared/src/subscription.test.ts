import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import { SHOWCASE_MAX, SHOWCASE_SIZE } from './community';
import {
  showcaseSizeFor,
  subscriptionActive,
  subscriptionBlocksNew,
  SUBSCRIPTION_WAIVER_TEXT,
} from './subscription';

const now = new Date('2026-12-12T12:00:00Z');
const later = new Date('2027-01-12T12:00:00Z');
const before = new Date('2026-12-01T12:00:00Z');

describe('Pixpedia+ : avantages actifs', () => {
  it('actif tant que la période payée court', () => {
    expect(subscriptionActive({ status: 'active', paidUntil: later }, now)).toBe(true);
    expect(subscriptionActive({ status: 'active', paidUntil: before }, now)).toBe(false);
  });
  it('résilié en fin de période : avantages gardés jusqu’au bout', () => {
    expect(subscriptionActive({ status: 'canceled', paidUntil: later }, now)).toBe(true);
  });
  it('jamais payé, ou aucun abonnement : aucun avantage', () => {
    expect(subscriptionActive({ status: 'incomplete', paidUntil: later }, now)).toBe(false);
    expect(subscriptionActive({ status: 'active', paidUntil: null }, now)).toBe(false);
    expect(subscriptionActive(null, now)).toBe(false);
  });
  it('un abonnement vivant empêche d’en prendre un second', () => {
    expect(subscriptionBlocksNew('active')).toBe(true);
    expect(subscriptionBlocksNew('past_due')).toBe(true);
    expect(subscriptionBlocksNew('canceled')).toBe(false);
    expect(subscriptionBlocksNew(null)).toBe(false);
  });
});

describe('Pixpedia+ : vitrine et réglages', () => {
  it('vitrine de 6, ou du réglage des abonnés (jamais plus que le maximum)', () => {
    expect(showcaseSizeFor(false, ECONOMY_DEFAULTS)).toBe(SHOWCASE_SIZE);
    expect(showcaseSizeFor(true, ECONOMY_DEFAULTS)).toBe(12);
    expect(ECONOMY_DEFAULTS.subscription.showcaseSize).toBeLessThanOrEqual(SHOWCASE_MAX);
  });
  it('valeurs décidées le 12/12 : 4,99 €, 150 Octets, pack de 8 cartes', () => {
    expect(ECONOMY_DEFAULTS.subscription).toEqual({
      priceCents: 499,
      monthlyOctets: 150,
      showcaseSize: 12,
      dailyPackCards: 8,
    });
  });
  it('la renonciation dit comment résilier', () => {
    expect(SUBSCRIPTION_WAIVER_TEXT).toMatch(/résilier à tout moment/);
  });
});

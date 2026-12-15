import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS, parseEconomyValue } from './economy';
import { SHOWCASE_MAX, SHOWCASE_SIZE } from './community';
import {
  showcaseSizeFor,
  subscriberPackSlot,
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
  it('valeurs décidées : 4,99 €, 150 Octets, pack de 8 cartes, 4 par jour toutes les 3 h', () => {
    expect(ECONOMY_DEFAULTS.subscription).toEqual({
      priceCents: 499,
      monthlyOctets: 150,
      showcaseSize: 12,
      dailyPackCards: 8,
      dailyPacks: 4,
      packIntervalHours: 3,
    });
  });
  it('un réglage enregistré avant le 15/12 garde 4 packs toutes les 3 h', () => {
    const parsed = parseEconomyValue('subscription', {
      priceCents: 499,
      monthlyOctets: 150,
      showcaseSize: 12,
      dailyPackCards: 8,
    });
    expect(parsed.ok && parsed.value.dailyPacks).toBe(4);
    expect(parsed.ok && parsed.value.packIntervalHours).toBe(3);
  });
  it('la renonciation dit comment résilier', () => {
    expect(SUBSCRIPTION_WAIVER_TEXT).toMatch(/résilier à tout moment/);
  });
});

describe('subscriberPackSlot', () => {
  const rule = { dailyPacks: 4, packIntervalHours: 3 };
  // 15/12/2026 en hiver : Paris = UTC+1.
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 15, h - 1, m));

  it('premier pack du jour : disponible', () => {
    expect(subscriberPackSlot([], at(8), rule)).toEqual({
      available: true,
      usedToday: 0,
      left: 4,
      nextAt: null,
    });
  });

  it('3 h entre deux packs', () => {
    const r = subscriberPackSlot([at(8)], at(10, 59), rule);
    expect(r.available).toBe(false);
    expect(r.nextAt).toEqual(at(11));
    expect(subscriberPackSlot([at(8)], at(11), rule).available).toBe(true);
  });

  it('4 par jour, le suivant à minuit (heure de Paris)', () => {
    const r = subscriberPackSlot([at(8), at(11), at(14), at(17)], at(22), rule);
    expect(r).toMatchObject({ available: false, usedToday: 4, left: 0 });
    expect(r.nextAt).toEqual(new Date(Date.UTC(2026, 11, 15, 23)));
  });

  it('les packs de la veille ne comptent pas, mais l’écart de 3 h passe minuit', () => {
    const veille = (h: number) => new Date(Date.UTC(2026, 11, 14, h - 1));
    const opened = [veille(14), veille(17), veille(20), veille(23)];
    expect(subscriberPackSlot(opened, at(1), rule)).toMatchObject({
      available: false,
      usedToday: 0,
      nextAt: at(2),
    });
    expect(subscriberPackSlot(opened, at(2), rule).available).toBe(true);
  });
});

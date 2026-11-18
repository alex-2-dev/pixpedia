import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import { fromParis } from './gameclock';
import {
  forcedMissingCards,
  overflowPacks,
  overflowStatus,
  passTier,
  seasonDailyStock,
} from './season';

const hours = [0, 6, 12, 18];
const window = { startsAt: fromParis(2026, 10, 19), playEndsAt: fromParis(2026, 11, 16) };

describe('seasonDailyStock', () => {
  it('jour d’ouverture : un pack dès l’ouverture à 19 h, le suivant à minuit', () => {
    const opening = { startsAt: fromParis(2027, 1, 8, 19), playEndsAt: null };
    expect(
      seasonDailyStock([0, 6, 12, 18], opening, 0, fromParis(2027, 1, 8, 18, 59)),
    ).toMatchObject({
      available: 0,
      nextAt: fromParis(2027, 1, 8, 19),
    });
    expect(
      seasonDailyStock([0, 6, 12, 18], opening, 0, fromParis(2027, 1, 8, 19, 1)),
    ).toMatchObject({
      available: 1,
      nextAt: fromParis(2027, 1, 9, 0),
    });
    // Le lendemain : les 4 créneaux habituels, rien de plus.
    expect(seasonDailyStock([0, 6, 12, 18], opening, 0, fromParis(2027, 1, 9, 23)).arrived).toBe(4);
  });
  it('un pack à chaque créneau, qui s’accumule dans la journée', () => {
    expect(seasonDailyStock(hours, window, 0, fromParis(2026, 10, 20, 5, 59))).toMatchObject({
      available: 1,
      arrived: 1,
    });
    const evening = seasonDailyStock(hours, window, 1, fromParis(2026, 10, 20, 19));
    expect(evening).toMatchObject({ available: 3, arrived: 4 });
    // Prochain pack : demain 0 h ; fin du stock : minuit.
    expect(evening.nextAt!.toISOString()).toBe(fromParis(2026, 10, 21).toISOString());
    expect(evening.expiresAt.toISOString()).toBe(fromParis(2026, 10, 21).toISOString());
  });

  it('rien avant le début ni après la fin des packs de saison', () => {
    expect(seasonDailyStock(hours, window, 0, fromParis(2026, 10, 18, 20)).available).toBe(0);
    const last = seasonDailyStock(hours, window, 0, fromParis(2026, 11, 15, 20));
    expect(last.available).toBe(4);
    expect(last.nextAt).toBeNull();
    expect(seasonDailyStock(hours, window, 0, fromParis(2026, 11, 16, 8)).available).toBe(0);
  });

  it('une saison qui commence à midi ne donne que les packs de l’après-midi', () => {
    const noon = { ...window, startsAt: fromParis(2026, 10, 19, 12) };
    expect(seasonDailyStock(hours, noon, 0, fromParis(2026, 10, 19, 20)).arrived).toBe(2);
  });

  it('saison sans date de fin : les packs tombent toujours', () => {
    const open = { startsAt: window.startsAt, playEndsAt: null };
    const s = seasonDailyStock(hours, open, 0, fromParis(2027, 6, 1, 20));
    expect(s).toMatchObject({ available: 4, arrived: 4 });
    expect(s.nextAt!.toISOString()).toBe(fromParis(2027, 6, 2).toISOString());
  });

  it('un jour de changement d’heure garde ses 4 créneaux', () => {
    const w = { startsAt: fromParis(2026, 10, 1), playEndsAt: fromParis(2026, 11, 1) };
    expect(seasonDailyStock(hours, w, 0, fromParis(2026, 10, 25, 23)).arrived).toBe(4);
  });
});

describe('forcedMissingCards', () => {
  const rules = ECONOMY_DEFAULTS['seasonPack.antiDuplicate'];
  it('0 avant 80 %, 1 de 80 à 95 %, 2 au-delà', () => {
    expect(forcedMissingCards(0.79, rules)).toBe(0);
    expect(forcedMissingCards(0.8, rules)).toBe(1);
    expect(forcedMissingCards(0.94, rules)).toBe(1);
    expect(forcedMissingCards(0.95, rules)).toBe(2);
  });
});

describe('passe', () => {
  it('140 XP par palier, 40 au plus, puis un pack tous les 300 XP (10 au plus)', () => {
    expect(passTier(139, ECONOMY_DEFAULTS)).toBe(0);
    expect(passTier(140, ECONOMY_DEFAULTS)).toBe(1);
    expect(passTier(100_000, ECONOMY_DEFAULTS)).toBe(40);
    expect(overflowPacks(40 * 140 + 299, ECONOMY_DEFAULTS)).toBe(0);
    expect(overflowPacks(40 * 140 + 600, ECONOMY_DEFAULTS)).toBe(2);
    expect(overflowPacks(1_000_000, ECONOMY_DEFAULTS)).toBe(10);
  });

  it('retour #20 : packs bonus gagnés, plafond et XP avant le suivant', () => {
    const last = 40 * 140;
    expect(overflowStatus(last - 1, ECONOMY_DEFAULTS)).toBeNull();
    expect(overflowStatus(last, ECONOMY_DEFAULTS)).toEqual({ earned: 0, max: 10, nextIn: 300 });
    expect(overflowStatus(last + 650, ECONOMY_DEFAULTS)).toEqual({
      earned: 2,
      max: 10,
      nextIn: 250,
    });
    expect(overflowStatus(last + 3000, ECONOMY_DEFAULTS)).toEqual({
      earned: 10,
      max: 10,
      nextIn: null,
    });
    expect(overflowStatus(1_000_000, ECONOMY_DEFAULTS)?.nextIn).toBeNull();
  });
});

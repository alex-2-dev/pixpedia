import { describe, expect, it } from 'vitest';
import {
  addParisDays,
  fromParis,
  parisDaysBetween,
  gameTime,
  nextParisMidnight,
  parisDayKey,
  parisParts,
  parisSlots,
  parisWeekKey,
  parseTimeScale,
  startOfParisDay,
  startOfParisWeek,
} from './gameclock';

const iso = (d: Date) => d.toISOString();

describe('heure de Paris', () => {
  it('convertit en hiver (UTC+1) et en été (UTC+2)', () => {
    expect(iso(fromParis(2026, 1, 15, 6))).toBe('2026-01-15T05:00:00.000Z');
    expect(iso(fromParis(2026, 7, 15, 6))).toBe('2026-07-15T04:00:00.000Z');
  });

  it('donne le jour de Paris, pas le jour UTC', () => {
    // 23 h 30 UTC le 14 = 1 h 30 à Paris le 15 (été).
    expect(parisDayKey(new Date('2026-07-14T23:30:00Z'))).toBe('2026-07-15');
    expect(iso(startOfParisDay(new Date('2026-07-14T23:30:00Z')))).toBe('2026-07-14T22:00:00.000Z');
  });

  it('gère le passage à l’heure d’été (journée de 23 h)', () => {
    // Dimanche 29 mars 2026.
    const midnight = startOfParisDay(new Date('2026-03-29T12:00:00Z'));
    expect(iso(midnight)).toBe('2026-03-28T23:00:00.000Z');
    expect(nextParisMidnight(midnight).getTime() - midnight.getTime()).toBe(23 * 3600_000);
    // 2 h 30 n'existe pas : décalée à 3 h 30 (heure d'été).
    expect(parisParts(fromParis(2026, 3, 29, 2, 30)).hour).toBe(3);
  });

  it('gère le passage à l’heure d’hiver (journée de 25 h)', () => {
    // Dimanche 25 octobre 2026.
    const midnight = startOfParisDay(new Date('2026-10-25T12:00:00Z'));
    expect(nextParisMidnight(midnight).getTime() - midnight.getTime()).toBe(25 * 3600_000);
    expect(iso(fromParis(2026, 10, 25, 18))).toBe('2026-10-25T17:00:00.000Z');
  });

  it('commence la semaine le lundi à 0 h', () => {
    // Jeudi 15 octobre 2026 → lundi 12.
    const week = startOfParisWeek(new Date('2026-10-15T10:00:00Z'));
    expect(iso(week)).toBe('2026-10-11T22:00:00.000Z');
    expect(parisWeekKey(new Date('2026-10-18T21:59:00Z'))).toBe('2026-10-12');
    // Dimanche 23 h 30 à Paris = encore la même semaine ; lundi 0 h 00 = semaine suivante.
    expect(parisWeekKey(new Date('2026-10-18T22:00:00Z'))).toBe('2026-10-19');
  });

  it('change de mois et d’année', () => {
    expect(parisDayKey(nextParisMidnight(new Date('2026-12-31T12:00:00Z')))).toBe('2027-01-01');
    expect(parisWeekKey(new Date('2027-01-01T12:00:00Z'))).toBe('2026-12-28');
  });
});

describe('parisSlots', () => {
  const hours = [0, 6, 12, 18];

  it('compte les créneaux passés depuis minuit, minuit compris', () => {
    expect(parisSlots(fromParis(2026, 10, 15, 0), hours).passed).toBe(1);
    expect(parisSlots(fromParis(2026, 10, 15, 5, 59), hours).passed).toBe(1);
    expect(parisSlots(fromParis(2026, 10, 15, 6), hours).passed).toBe(2);
    expect(parisSlots(fromParis(2026, 10, 15, 23, 59), hours).passed).toBe(4);
  });

  it('donne le prochain créneau, demain 0 h après 18 h', () => {
    expect(iso(parisSlots(fromParis(2026, 10, 15, 13), hours).next)).toBe(
      iso(fromParis(2026, 10, 15, 18)),
    );
    expect(iso(parisSlots(fromParis(2026, 10, 15, 19), hours).next)).toBe(
      iso(fromParis(2026, 10, 16, 0)),
    );
  });
});

describe('temps accéléré', () => {
  it('est toujours désactivé en production', () => {
    const ts = parseTimeScale({ SEASON_TIME_SCALE: '60', NODE_ENV: 'production' });
    expect(ts.scale).toBe(1);
  });

  it('ignore une échelle invalide ou inférieure à 1', () => {
    expect(parseTimeScale({ SEASON_TIME_SCALE: 'vite' }).scale).toBe(1);
    expect(parseTimeScale({ SEASON_TIME_SCALE: '0.5' }).scale).toBe(1);
  });

  it('accélère à partir de l’origine partagée', () => {
    const ts = parseTimeScale({
      SEASON_TIME_SCALE: '60',
      SEASON_CLOCK_ORIGIN: '2026-10-15T08:00:00Z',
    });
    const real = Date.parse('2026-10-15T08:01:00Z');
    expect(iso(gameTime(real, ts))).toBe('2026-10-15T09:00:00.000Z');
  });

  it('prend minuit (Paris) du jour réel comme origine par défaut', () => {
    const ts = parseTimeScale({ SEASON_TIME_SCALE: '24' }, new Date('2026-10-15T10:00:00Z'));
    expect(new Date(ts.originMs).toISOString()).toBe('2026-10-14T22:00:00.000Z');
  });

  it('laisse le temps réel à l’échelle 1', () => {
    const ts = parseTimeScale({});
    expect(gameTime(1_000_000, ts).getTime()).toBe(1_000_000);
  });
});

describe('parisDaysBetween', () => {
  it('compte les jours de Paris, pas les tranches de 24 h', () => {
    // 23 h 50 puis 0 h 10 à Paris : jour suivant.
    expect(
      parisDaysBetween(new Date('2026-10-14T21:50:00Z'), new Date('2026-10-14T22:10:00Z')),
    ).toBe(1);
    expect(
      parisDaysBetween(new Date('2026-10-14T08:00:00Z'), new Date('2026-10-14T20:00:00Z')),
    ).toBe(0);
    // Changement d'heure (25 octobre 2026).
    expect(
      parisDaysBetween(new Date('2026-10-24T12:00:00Z'), new Date('2026-10-26T12:00:00Z')),
    ).toBe(2);
  });
});

describe('addParisDays', () => {
  it('garde minuit à Paris à travers le changement d’heure', () => {
    const start = fromParis(2026, 10, 19);
    expect(addParisDays(start, 28).toISOString()).toBe(fromParis(2026, 11, 16).toISOString());
    expect(parisParts(addParisDays(start, 28)).hour).toBe(0);
  });
});

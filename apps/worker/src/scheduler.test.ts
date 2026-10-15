import { describe, expect, it } from 'vitest';
import { isDue, lastOccurrence } from './scheduler';

const iso = (d: Date | null) => d?.toISOString() ?? null;

describe('lastOccurrence', () => {
  it('dailyUtc : aujourd’hui si l’heure est passée, sinon hier', () => {
    const s = { kind: 'dailyUtc', hour: 4 } as const;
    expect(iso(lastOccurrence(s, new Date('2026-10-15T05:00:00Z')))).toBe(
      '2026-10-15T04:00:00.000Z',
    );
    expect(iso(lastOccurrence(s, new Date('2026-10-15T03:59:00Z')))).toBe(
      '2026-10-14T04:00:00.000Z',
    );
  });

  it('dailyParis : à l’heure de Paris, en été comme en hiver', () => {
    const s = { kind: 'dailyParis', hour: 23 } as const;
    // Été : 23 h à Paris = 21 h UTC.
    expect(iso(lastOccurrence(s, new Date('2026-07-15T21:30:00Z')))).toBe(
      '2026-07-15T21:00:00.000Z',
    );
    expect(iso(lastOccurrence(s, new Date('2026-07-15T20:30:00Z')))).toBe(
      '2026-07-14T21:00:00.000Z',
    );
    // Hiver : 23 h à Paris = 22 h UTC.
    expect(iso(lastOccurrence(s, new Date('2026-12-15T22:05:00Z')))).toBe(
      '2026-12-15T22:00:00.000Z',
    );
  });

  it('every : arrondi au pas inférieur', () => {
    const s = { kind: 'every', minutes: 15 } as const;
    expect(iso(lastOccurrence(s, new Date('2026-10-15T10:44:59Z')))).toBe(
      '2026-10-15T10:30:00.000Z',
    );
  });
});

describe('isDue', () => {
  const s = { kind: 'dailyUtc', hour: 4 } as const;
  const now = new Date('2026-10-15T05:00:00Z');

  it('dû si jamais lancé', () => {
    expect(iso(isDue(s, null, now))).toBe('2026-10-15T04:00:00.000Z');
  });

  it('pas dû si l’échéance du jour est déjà traitée', () => {
    expect(isDue(s, new Date('2026-10-15T04:00:00Z'), now)).toBeNull();
  });

  it('dû une seule fois même après plusieurs jours d’arrêt (pas de rattrapage en rafale)', () => {
    expect(iso(isDue(s, new Date('2026-10-10T04:00:00Z'), now))).toBe('2026-10-15T04:00:00.000Z');
  });
});

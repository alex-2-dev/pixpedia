import { describe, expect, it } from 'vitest';
import { isRecentBlocked } from './series';

const now = new Date('2026-11-27T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe('jeux récents (spec §3.3, exception du 27/11)', () => {
  it('moins de 6 mois ou moins de 10 notes : en attente', () => {
    expect(isRecentBlocked(daysAgo(30), 50, now, 80)).toBe(true);
    expect(isRecentBlocked(daysAgo(200), 5, now, 90)).toBe(true);
    expect(isRecentBlocked(daysAgo(200), 10, now, 70)).toBe(false);
    expect(isRecentBlocked(daysAgo(400), 0, now, null)).toBe(false);
  });

  it('consacré (100 notes, 85/100) : sort de l’attente tout de suite', () => {
    // GTA VI : 8 jours, 9,4 sur 307 notes.
    expect(isRecentBlocked(daysAgo(8), 310, now, 94)).toBe(false);
    // Bien noté mais pas assez de notes, ou beaucoup de notes mais moyen : en attente.
    expect(isRecentBlocked(daysAgo(8), 99, now, 95)).toBe(true);
    expect(isRecentBlocked(daysAgo(8), 500, now, 84.9)).toBe(true);
    // Sans note (seulement de la popularité) : jamais consacré.
    expect(isRecentBlocked(daysAgo(8), 500, now, null)).toBe(true);
  });
});

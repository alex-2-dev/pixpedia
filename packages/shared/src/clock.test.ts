import { describe, expect, it } from 'vitest';
import { clockOffset, formatRemaining, packsGained, remainingMs, retryDelayMs } from './clock';

describe('horloge du stock de packs', () => {
  it('mesure le décalage au milieu de l’aller-retour', () => {
    // Téléphone en avance de 30 s : il envoie à 1 000 030, reçoit à 1 000 130 ; le serveur dit 1 000 050.
    const offset = clockOffset(new Date(1_000_050).toISOString(), 1_000_030, 1_000_130);
    expect(offset).toBe(-30);
  });

  it('décompte à l’heure du serveur, même si le téléphone est en avance', () => {
    const target = new Date(100_000).toISOString();
    // Le téléphone croit être à 100 000 (fini), mais il a 30 s d'avance : il reste 30 s.
    expect(remainingMs(target, 100_000, -30_000)).toBe(30_000);
    expect(remainingMs(target, 200_000, 0)).toBe(0);
  });

  it('réessaie de plus en plus lentement', () => {
    expect([0, 1, 2, 3].map(retryDelayMs)).toEqual([2000, 5000, 15_000, 15_000]);
  });

  it('compte les packs arrivés, plusieurs pendant une absence', () => {
    expect(packsGained(undefined, 3)).toBe(0);
    expect(packsGained(0, 1)).toBe(1);
    expect(packsGained(2, 6)).toBe(4);
    expect(packsGained(5, 4)).toBe(0);
  });

  it('affiche minutes et secondes, arrondies à la seconde supérieure', () => {
    expect(formatRemaining(4 * 60_000 + 7_000)).toBe('4:07');
    expect(formatRemaining(500)).toBe('0:01');
    expect(formatRemaining(3_723_000)).toBe('1:02:03');
    expect(formatRemaining(-5)).toBe('0:00');
  });
});

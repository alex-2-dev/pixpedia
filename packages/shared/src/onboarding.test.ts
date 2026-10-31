import { describe, expect, it } from 'vitest';
import { favoritePick, favoriteSlots } from './onboarding';

describe('franchise favorite : tirage pondéré (retours du 31/10)', () => {
  it('chaque carte de la franchise pèse deux fois plus, à rareté égale', () => {
    // Pool de 10 cartes, dont les cartes 101 et 102 de la franchise (cases 1 et 2).
    const pool = [101, 102, 3, 4, 5, 6, 7, 8, 9, 10];
    const fav = [101, 102];
    const slots = favoriteSlots(pool.length, fav, 2);
    expect(slots).toBe(12);
    const hits = new Map<number, number>();
    for (let roll = 1; roll <= slots; roll++) {
      const p = favoritePick(roll, pool.length, fav);
      const card = 'cardId' in p ? p.cardId : pool[p.poolIdx - 1]!;
      hits.set(card, (hits.get(card) ?? 0) + 1);
    }
    expect(hits.get(101)).toBe(2);
    expect(hits.get(102)).toBe(2);
    expect(hits.get(3)).toBe(1);
  });

  it('poids 1, franchise absente ou pool vide : tirage inchangé', () => {
    expect(favoriteSlots(10, [1, 2], 1)).toBe(10);
    expect(favoriteSlots(10, [], 2)).toBe(10);
    expect(favoriteSlots(0, [1], 2)).toBe(0);
    expect(favoritePick(4, 10, [])).toEqual({ poolIdx: 4 });
  });
});

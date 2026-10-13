import { describe, expect, it } from 'vitest';
import { rarityRank, type Rarity } from '@pixpedia/shared';
import { recapCardWidth, revealOrder, tearDurationMs, type OpeningCard } from './types';

const card = (pack: number, rarity: Rarity, name: string): OpeningCard => ({
  pack,
  rarity,
  isNew: false,
  card: { name } as OpeningCard['card'],
});

describe('tearDurationMs', () => {
  it('suit la maquette : 1,75 s pour 1 pack, 3,26 s pour 7', () => {
    expect(tearDurationMs(1)).toBe(1750);
    expect(tearDurationMs(7)).toBe(3260);
    expect(tearDurationMs(2)).toBe(1360);
  });
});

describe('revealOrder', () => {
  it('garde l’ordre des packs et sort la plus rare de chaque pack en dernier', () => {
    const order = revealOrder(
      [
        card(1, 'boss', 'A'),
        card(1, 'starter', 'B'),
        card(1, 'combo', 'C'),
        card(2, 'hof', 'D'),
        card(2, 'bonus', 'E'),
      ],
      rarityRank,
    );
    expect(order.map((c) => c.card.name)).toEqual(['B', 'C', 'A', 'E', 'D']);
  });

  it('est stable entre cartes de même rareté', () => {
    const order = revealOrder([card(1, 'starter', 'X'), card(1, 'starter', 'Y')], rarityRank);
    expect(order.map((c) => c.card.name)).toEqual(['X', 'Y']);
  });
});

describe('recapCardWidth', () => {
  it('1 pack : 3 + 2 sur téléphone, 5 sur une ligne sur ordinateur', () => {
    const phone = recapCardWidth(5, 343, 347);
    expect(Math.floor((343 + 10) / (phone + 10))).toBe(3);
    expect(recapCardWidth(5, 1068, 580)).toBe(180);
    expect(Math.floor((1068 + 10) / (180 + 10))).toBeGreaterThanOrEqual(5);
  });

  it('7 packs sur téléphone : 4 colonnes et défilement vertical de la grille', () => {
    const w = recapCardWidth(35, 343, 347);
    expect(w).toBe(78);
    expect(Math.floor((343 + 10) / (w + 10))).toBe(4);
  });
});

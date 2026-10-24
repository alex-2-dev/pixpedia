import { describe, expect, it } from 'vitest';
import { budgetMessage, cardBlockReason, deckBudget } from './deck-budget';

describe('budget du deck', () => {
  it('reste, cartes à ajouter, moyenne par carte', () => {
    const b = deckBudget({ count: 8, cost: 30, deckSize: 15, budget: 40 });
    expect(b).toEqual({ remaining: 10, slots: 7, perCard: 1.4, valid: false });
    expect(budgetMessage(b)).toBe(
      'Il te reste 10 de budget pour 7 cartes, soit environ 1,4 par carte.',
    );
  });
  it('les cartes de la capture (8 cartes, 40/40) : plus rien ne rentre', () => {
    const b = deckBudget({ count: 8, cost: 40, deckSize: 15, budget: 40 });
    expect(cardBlockReason(1, b, 1)).toBe('Trop chère : il reste 0 de budget');
  });
  it('garde de quoi finir le deck', () => {
    const b = deckBudget({ count: 10, cost: 30, deckSize: 15, budget: 40 });
    expect(cardBlockReason(6, b, 1)).toBe(null);
    expect(cardBlockReason(7, b, 1)).toMatch(/garde au moins 4 pour les 4 autres cartes/);
    expect(cardBlockReason(6, b, 2)).toMatch(/garde au moins 8/);
  });
  it('15 cartes pour 40 : faisable avec une collection de départ (Starter 1, Bonus 2, Combo 3)', () => {
    const costs = [1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 4, 5, 6];
    const cost = costs.reduce((a, c) => a + c, 0);
    expect(cost).toBeLessThanOrEqual(40);
    expect(deckBudget({ count: 15, cost, deckSize: 15, budget: 40 }).valid).toBe(true);
    expect(cardBlockReason(1, deckBudget({ count: 15, cost, deckSize: 15, budget: 40 }), 1)).toBe(
      'Deck complet',
    );
  });
});

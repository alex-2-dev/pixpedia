import { describe, expect, it } from 'vitest';
import { boostedPick, boostedSlots } from './onboarding';

/** Combien de cases mènent à chaque carte (pool de 10, cartes 1 à 10 aux cases 1 à 10). */
function weights(n: number, boosts: { cardId: number; weight: number }[]) {
  const hits = new Map<number, number>();
  for (let roll = 1; roll <= boostedSlots(n, boosts); roll++) {
    const p = boostedPick(roll, n, boosts);
    const card = 'cardId' in p ? p.cardId : p.poolIdx;
    hits.set(card, (hits.get(card) ?? 0) + 1);
  }
  return hits;
}

describe('tirage pondéré : franchise ×2, souhaits ×1,5 (01/11)', () => {
  it('franchise ×2 : deux fois plus de chances qu’une autre carte de la même rareté', () => {
    const w = weights(10, [{ cardId: 1, weight: 2 }]);
    expect(w.get(1)).toBe(4);
    expect(w.get(2)).toBe(2);
  });
  it('souhait ×1,5, et franchise + souhait = ×3', () => {
    const w = weights(10, [
      { cardId: 3, weight: 1.5 },
      { cardId: 4, weight: 3 },
    ]);
    expect(w.get(3)).toBe(3);
    expect(w.get(4)).toBe(6);
    expect(w.get(5)).toBe(2);
  });
  it('sans boost ou pool vide : tirage inchangé', () => {
    expect(boostedSlots(10, [])).toBe(20);
    expect(boostedSlots(0, [{ cardId: 1, weight: 2 }])).toBe(0);
    expect(boostedPick(7, 10, [])).toEqual({ poolIdx: 4 });
  });
});

import { describe, expect, it } from 'vitest';
import { destroyedThisTurn } from './turn-log';

describe('cartes détruites pendant un tour', () => {
  it('carte posée et détruite le même tour : identité donnée par la pose', () => {
    expect(
      destroyedThisTurn(
        [
          { type: 'pose', side: 0, uid: 3, cardId: 30 },
          { type: 'pose', side: 1, uid: 9, cardId: 90 },
          { type: 'hit', from: 0, damage: 120, familyBonus: false, riposte: false },
          { type: 'destroyed', side: 1, uid: 9 },
        ],
        [null, null],
      ),
    ).toEqual([{ side: 1, uid: 9, cardId: 90, damage: 120 }]);
  });
  it('carte déjà en jeu : identité gardée d’avant le tour, dégâts additionnés', () => {
    expect(
      destroyedThisTurn(
        [
          { type: 'hit', from: 1, damage: 20, familyBonus: false, riposte: false },
          { type: 'hit', from: 1, damage: 15, familyBonus: false, riposte: true },
          { type: 'destroyed', side: 0, uid: 4 },
        ],
        [{ uid: 4, cardId: 40 }, null],
      ),
    ).toEqual([{ side: 0, uid: 4, cardId: 40, damage: 35 }]);
  });
  it('rien de détruit : liste vide', () => {
    expect(destroyedThisTurn([{ type: 'pass', side: 0 }], [null, null])).toEqual([]);
  });
});

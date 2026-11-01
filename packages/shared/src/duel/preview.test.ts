import { describe, expect, it } from 'vitest';
import { DUEL_RULES_DEFAULTS as R, type DuelCard, type DuelUnit } from './engine';
import { previewClash } from './preview';

const card = (o: Partial<DuelCard>): DuelCard => ({
  cardId: 1,
  rarity: 'starter',
  family: 'action',
  atk: 60,
  def: 20,
  hp: 99,
  spd: 50,
  cost: 1,
  ...o,
});
const unit = (uid: number, c: DuelCard): DuelUnit => ({ uid, card: c, hp: c.hp });

describe('aperçu du combat (retour #14)', () => {
  const input = {
    turn: 1,
    me: { field: { unit: unit(1, card({})), position: 'parry' as const }, energy: 3, history: [] },
    opponent: {
      field: { unit: unit(2, card({ cardId: 2, def: 40, spd: 40 })), position: 'parry' as const },
      energy: 3,
      history: [],
    },
  };
  it('attaque : gagne contre la charge, perd contre la parade, égalité contre l’attaque', () => {
    const p = previewClash(input, 'attack', R)!;
    expect(p.map((x) => [x.theirs, x.outcome])).toEqual([
      ['attack', 'even'],
      ['parry', 'lose'],
      ['charge', 'win'],
    ]);
    // Contre une parade : 40 × 0,2 = 8 infligés, riposte (40 − 10) × 1,3 = 39 reçus.
    expect(p[1]).toMatchObject({ dealt: 8, taken: 39 });
  });
  it('deux parades : énergie gagnée, aucun dégât', () => {
    expect(previewClash(input, 'parry', R)![1]).toMatchObject({ dealt: 0, taken: 0, energy: 1 });
  });
  it('sans carte adverse en jeu : pas d’aperçu', () => {
    expect(
      previewClash({ ...input, opponent: { ...input.opponent, field: null } }, 'attack', R),
    ).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { RARITY_KEYS } from './constants';
import {
  classicPackExpectation,
  effectiveSlotOdds,
  guaranteedSlotOdds,
  guaranteedPackExpectation,
  oddsRoundingIssues,
  seasonPackExpectation,
  slotDistribution,
  zeroDist,
} from './drop-model';
import { CLASSIC_PACK_ODDS, DEFAULT_PACK_ODDS, rollRarity, type SlotOdds } from './packs';

/** Loi de `rollRarity` en essayant les 10 000 valeurs possibles du hasard. */
function enumerate(odds: SlotOdds) {
  const d = zeroDist();
  for (let v = 0; v < 10_000; v++) d[rollRarity(odds, () => v)] += 1 / 10_000;
  return d;
}

describe('modèle des taux attendus', () => {
  it('slotDistribution reproduit rollRarity à l’identique', () => {
    for (const odds of [
      CLASSIC_PACK_ODDS[0]!,
      ...DEFAULT_PACK_ODDS,
      { starter: 45, bonus: 30, combo: 15, boss: 7, final: 2.4, hof: 0.6 },
      { starter: 33.333, bonus: 33.333, combo: 33.334 },
      { combo: 60, boss: 28.333333333333332, final: 9.333333333333334, hof: 2.3333333333333335 },
    ]) {
      const exact = enumerate(odds);
      const model = slotDistribution(odds);
      for (const r of RARITY_KEYS) expect(model[r]).toBeCloseTo(exact[r], 12);
    }
  });

  it('taux du pack classique : aucun écart d’arrondi', () => {
    expect(oddsRoundingIssues(CLASSIC_PACK_ODDS[0]!)).toEqual([]);
  });

  it('pack classique : la garantie relève le 5e emplacement à Boss', () => {
    const normal = classicPackExpectation(CLASSIC_PACK_ODDS, 0);
    expect(normal.expected.hof).toBeCloseTo(0.005, 12);
    expect(normal.expected.boss).toBeCloseTo(0.2, 12);
    expect(normal.pBossPlus).toBeCloseTo(1 - 0.95 ** 5, 12);
    const pity = classicPackExpectation(CLASSIC_PACK_ODDS, 10);
    expect(pity.pBossPlus).toBe(1);
    // 4 emplacements normaux + le 5e : tout ce qui est sous Boss devient Boss (95 % + 4 %).
    expect(pity.expected.boss).toBeCloseTo(4 * 0.04 + 0.99, 12);
    expect(pity.expected.hof).toBeCloseTo(0.005, 12);
  });

  it('repli : un set sans Hall of Fame donne un Boss final à la place', () => {
    const noHof = classicPackExpectation(CLASSIC_PACK_ODDS, 0, (r) => r !== 'hof');
    expect(noHof.expected.hof).toBe(0);
    expect(noHof.expected.final).toBeCloseTo(5 * (0.009 + 0.001), 12);
  });

  it('pack garanti (combat) et pack de saison', () => {
    const combat = guaranteedPackExpectation(
      { starter: 40, bonus: 30, combo: 18, boss: 8.5, final: 2.8, hof: 0.7 },
      5,
      'combo',
    );
    const total = RARITY_KEYS.reduce((a, r) => a + combat[r], 0);
    expect(total).toBeCloseTo(5, 9);
    expect(combat.starter).toBeCloseTo(4 * 0.4, 9);
    // Emplacement garanti : 2,333… % → 233 dix-millièmes (le reste va aux plus grands restes,
    // plus au Hall of Fame : audit A3).
    expect(combat.hof).toBeCloseTo(4 * 0.007 + 0.0233, 12);
    const odds = { starter: 45, bonus: 30, combo: 15, boss: 7, final: 2.4, hof: 0.6 };
    expect(seasonPackExpectation(odds, false, true).hof).toBeCloseTo(0.03, 12);
    expect(seasonPackExpectation(odds, true, true).hof).toBeCloseTo(4 * 0.006 + 1, 12);
    expect(seasonPackExpectation(odds, true, false).hof).toBeCloseTo(0.03, 12);
  });

  it('audit A3 : taux publiés d’un set sans Hall of Fame (repli compris)', () => {
    const slots = effectiveSlotOdds(CLASSIC_PACK_ODDS, (r) => r !== 'hof');
    expect(slots).toHaveLength(5);
    expect(slots[0]).toEqual({ starter: 55, bonus: 28, combo: 12, boss: 4, final: 1 });
    // Set complet : les taux du pack, inchangés.
    expect(effectiveSlotOdds(CLASSIC_PACK_ODDS, () => true)[4]).toEqual(CLASSIC_PACK_ODDS[4]);
  });

  it('audit A3 : taux publiés du pack de combat, emplacement garanti compris', () => {
    const slots = guaranteedSlotOdds(
      { starter: 40, bonus: 30, combo: 18, boss: 8.5, final: 2.8, hof: 0.7 },
      5,
      'combo',
    );
    expect(slots).toHaveLength(5);
    expect(slots[0]).toEqual({
      starter: 40,
      bonus: 30,
      combo: 18,
      boss: 8.5,
      final: 2.8,
      hof: 0.7,
    });
    expect(slots[4]).toEqual({ combo: 60, boss: 28.34, final: 9.33, hof: 2.33 });
  });
});

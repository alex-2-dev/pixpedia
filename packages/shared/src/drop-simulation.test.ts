/**
 * Non-régression des taux (audit A3) : 1 000 000 d'ouvertures par type de pack, tirées avec
 * `crypto.randomInt` et les fonctions du serveur (`rollRarity`, `applyPity`, repli, emplacement
 * garanti, garantie Hall of Fame de saison). Pour chaque rareté, l'écart entre le taux observé
 * et le taux exact du modèle (`drop-model`) doit rester sous 0,1 point.
 */
import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RARITY_KEYS, type Rarity } from './constants';
import {
  addDist,
  classicPackExpectation,
  guaranteedLastSlot,
  guaranteedPackExpectation,
  seasonPackExpectation,
  zeroDist,
  type RarityDist,
} from './drop-model';
import { ECONOMY_DEFAULTS } from './economy';
import {
  CLASSIC_PACK_ODDS,
  PACK_SIZE,
  applyPity,
  perCardSlots,
  resetsPity,
  rollRarity,
  type SlotOdds,
} from './packs';
import { rarityFallbackOrder } from './progression';

const PACKS = 1_000_000;
const MAX_GAP_POINTS = 0.1;
const rnd = (max: number) => randomInt(max);

function compare(observed: RarityDist, expected: RarityDist) {
  const cards = RARITY_KEYS.reduce((a, r) => a + observed[r], 0);
  const gaps = Object.fromEntries(
    RARITY_KEYS.map((r) => [r, (Math.abs(observed[r] - expected[r]) / cards) * 100]),
  ) as Record<Rarity, number>;
  for (const r of RARITY_KEYS) expect(gaps[r], `écart ${r}`).toBeLessThan(MAX_GAP_POINTS);
  console.log(
    RARITY_KEYS.map(
      (r) => `${r} ${((observed[r] / cards) * 100).toFixed(3)} % (écart ${gaps[r].toFixed(3)} pt)`,
    ).join(' · '),
  );
  return gaps;
}

/** Pack classique ou de set (`openPack`) : garantie Boss sur le 5e emplacement, puis repli. */
function simulateClassic(slots: readonly SlotOdds[], available: (r: Rarity) => boolean) {
  const observed = zeroDist();
  let expected = zeroDist();
  let pity = 0;
  for (let p = 0; p < PACKS; p++) {
    expected = addDist(expected, classicPackExpectation(slots, pity, available).expected);
    const drawn: Rarity[] = [];
    for (let s = 0; s < PACK_SIZE; s++) {
      let rolled = rollRarity(slots[s]!, rnd);
      if (s === PACK_SIZE - 1) rolled = applyPity(rolled, pity);
      drawn.push(rarityFallbackOrder(rolled).find(available)!);
    }
    for (const r of drawn) observed[r] += 1;
    pity = resetsPity(drawn) ? 0 : pity + 1;
  }
  return { observed, expected };
}

/** Packs de `drawStandardCards` : dernier emplacement limité aux raretés >= `guaranteed`. */
function simulateGuaranteed(odds: SlotOdds, size: number, guaranteed: Rarity) {
  const observed = zeroDist();
  const last = guaranteedLastSlot(odds, guaranteed);
  for (let p = 0; p < PACKS; p++) {
    for (let s = 0; s < size; s++) observed[rollRarity(s === size - 1 ? last : odds, rnd)] += 1;
  }
  const one = guaranteedPackExpectation(odds, size, guaranteed);
  return { observed, expected: addDist(zeroDist(), one, PACKS) };
}

// Environ 4 minutes : hors de `pnpm test`, lancé par `pnpm test:drops` (DROP_SIM=1).
describe.skipIf(!process.env.DROP_SIM)(
  'simulation : 1 000 000 d’ouvertures par type de pack (écart < 0,1 point)',
  () => {
    const eco = ECONOMY_DEFAULTS;

    it('classique (garantie Boss comprise)', () => {
      const { observed, expected } = simulateClassic(CLASSIC_PACK_ODDS, () => true);
      compare(observed, expected);
    }, 120_000);

    it('boutique : set sans Hall of Fame (repli sur Boss final)', () => {
      const { observed, expected } = simulateClassic(CLASSIC_PACK_ODDS, (r) => r !== 'hof');
      expect(observed.hof).toBe(0);
      compare(observed, expected);
    }, 120_000);

    it('saison (Hall of Fame garanti tous les 120 packs)', () => {
      const odds = eco['seasonPack.odds'] as SlotOdds;
      const every = eco['seasonPack.hofGuaranteeEvery'];
      const observed = zeroDist();
      let expected = zeroDist();
      let since = 0;
      for (let p = 0; p < PACKS; p++) {
        const guarantee = since + 1 >= every;
        expected = addDist(expected, seasonPackExpectation(odds, guarantee, true));
        const drawn: Rarity[] = [];
        for (let s = 0; s < PACK_SIZE; s++)
          drawn.push(s === PACK_SIZE - 1 && guarantee ? 'hof' : rollRarity(odds, rnd));
        for (const r of drawn) observed[r] += 1;
        since = drawn.includes('hof') ? 0 : since + 1;
      }
      compare(observed, expected);
    }, 120_000);

    it('combat (dernier emplacement Combo ou mieux)', () => {
      const c = eco.combatPack;
      const { observed, expected } = simulateGuaranteed(
        c.odds as SlotOdds,
        c.size,
        c.guaranteedRarity,
      );
      compare(observed, expected);
    }, 120_000);

    it('collection (taux du classique, Combo ou mieux en dernier)', () => {
      const { observed, expected } = simulateGuaranteed(
        eco['classicPack.odds'] as SlotOdds,
        eco.collectionPack.size,
        eco.collectionPack.guaranteedRarity,
      );
      compare(observed, expected);
    }, 120_000);

    it('clan', () => {
      const c = eco.clans.clanPack;
      const { observed, expected } = simulateGuaranteed(
        c.odds as SlotOdds,
        c.size,
        c.guaranteedRarity,
      );
      compare(observed, expected);
    }, 120_000);

    it('parrainage et bienvenue', () => {
      const { observed, expected } = simulateGuaranteed(
        eco['classicPack.odds'] as SlotOdds,
        PACK_SIZE,
        'starter',
      );
      compare(observed, expected);
    }, 120_000);

    it('événement : thème sans Boss final ni Hall of Fame (repli)', () => {
      const slots = perCardSlots(eco['classicPack.odds'] as SlotOdds);
      const available = (r: Rarity) => r !== 'final' && r !== 'hof';
      const observed = zeroDist();
      for (let p = 0; p < PACKS; p++) {
        for (let s = 0; s < PACK_SIZE; s++)
          observed[rarityFallbackOrder(rollRarity(slots[s]!, rnd)).find(available)!] += 1;
      }
      const one = classicPackExpectation(slots, 0, available).expected;
      compare(observed, addDist(zeroDist(), one, PACKS));
    }, 120_000);
  },
);

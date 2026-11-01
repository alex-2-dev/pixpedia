import { describe, expect, it } from 'vitest';
import { FAMILY_KEYS, RARITY_KEYS } from '../constants';
import { parseEconomyValue } from '../economy';
import { seededRandom } from '../sim-economy';
import { duelBot, equilibrium, randomBot, stubbornBot } from './bots';
import { DUEL_RULES_DEFAULTS as R, deckIssues, type DuelCard } from './engine';
import { buildDeck, playDuel, simulateDuels, suggestCostOverrides } from './sim';

// Pool synthétique : stats 10 à 99, familles et raretés réparties.
const rng0 = seededRandom(7);
const stat = () => 10 + Math.floor(rng0() * 90);
const POOL: DuelCard[] = Array.from({ length: 600 }, (_, i) => {
  const rarity = RARITY_KEYS[Math.min(5, Math.floor(rng0() ** 2 * 6))]!;
  return {
    cardId: i + 1,
    rarity,
    family: FAMILY_KEYS[i % 6]!,
    atk: stat(),
    def: stat(),
    hp: stat(),
    spd: stat(),
    cost: R.costs[rarity],
  };
});

describe('duel : decks, bots et simulation', () => {
  it('construit toujours un deck réglementaire (thème ou non)', () => {
    const rng = seededRandom(1);
    for (let i = 0; i < 200; i++) {
      const deck = buildDeck(POOL, R, rng, i % 2 ? { family: FAMILY_KEYS[i % 6] } : {});
      expect(deckIssues(deck, R)).toEqual([]);
    }
  });
  it('une partie entre bots se termine toujours, au plus au tour 20', () => {
    const rng = seededRandom(2);
    for (let i = 0; i < 200; i++) {
      const decks = [buildDeck(POOL, R, rng), buildDeck(POOL, R, rng)] as [DuelCard[], DuelCard[]];
      const bots =
        i % 2
          ? ([duelBot('hard'), randomBot] as const)
          : ([randomBot, stubbornBot('parry')] as const);
      const r = playDuel(decks, [bots[0], bots[1]], R, rng);
      expect(r.turns).toBeLessThanOrEqual(R.maxTurns);
      expect(['ko', 'out_of_cards', 'turn_limit']).toContain(r.reason);
    }
  });
  it('le bot Difficile bat nettement le hasard et celui qui répète une posture', () => {
    const rng = seededRandom(3);
    let wins = 0;
    let vsStubborn = 0;
    for (let i = 0; i < 100; i++) {
      const decks = [buildDeck(POOL, R, rng), buildDeck(POOL, R, rng)] as [DuelCard[], DuelCard[]];
      if (playDuel(decks, [duelBot('hard'), randomBot], R, rng).winner === 0) wins++;
      if (playDuel(decks, [duelBot('hard'), stubbornBot('attack')], R, rng).winner === 0)
        vsStubborn++;
    }
    expect(wins / 100).toBeGreaterThan(0.6);
    expect(vsStubborn / 100).toBeGreaterThan(0.6);
  }, 60_000);
  it('équilibre d’un pierre-feuille-ciseaux : un tiers chacun', () => {
    const rps = [
      [0, -1, 1],
      [1, 0, -1],
      [-1, 1, 0],
    ];
    for (const p of equilibrium(rps, 3000)) expect(p).toBeCloseTo(1 / 3, 1);
  });
  it('pose simultanée : pas d’avantage au joueur 0 ; résumé complet', () => {
    const s = simulateDuels({
      pool: POOL,
      rules: R,
      games: 400,
      rng: seededRandom(4),
      minGamesPerCard: 50,
    });
    expect(s.games).toBe(400);
    expect(s.side0WinRate).toBeGreaterThan(0.42);
    expect(s.side0WinRate).toBeLessThan(0.58);
    expect(s.turns.p50).toBeGreaterThan(3);
    expect(Object.values(s.families).every((f) => f.games > 0)).toBe(true);
  }, 60_000);
});

describe('corrections de coût', () => {
  it('+1 aux cartes les plus fortes de chaque rareté, rien aux autres', () => {
    const o = suggestCostOverrides(POOL, 0.9);
    const n = Object.keys(o).length;
    expect(n).toBeGreaterThan(POOL.length * 0.08);
    expect(n).toBeLessThan(POOL.length * 0.15);
    for (const [id, cost] of Object.entries(o)) {
      expect(cost).toBe(POOL.find((c) => c.cardId === Number(id))!.cost + 1);
      expect(cost).toBeLessThanOrEqual(6);
    }
    // Carte déjà à 6 : jamais de correction (retours de test A2, coûts à 7 en prod).
    const capped = POOL.map((c) => (c.rarity === 'hof' ? { ...c, cost: 6 } : c));
    const o6 = suggestCostOverrides(capped, 0.9);
    expect(capped.some((c) => c.rarity === 'hof')).toBe(true);
    expect(capped.filter((c) => c.rarity === 'hof').some((c) => String(c.cardId) in o6)).toBe(
      false,
    );
  });
  it('réglages : un coût au-delà de 6 est refusé', () => {
    expect(parseEconomyValue('duel.costOverrides', { '12': 7 }).ok).toBe(false);
    expect(parseEconomyValue('duel.costOverrides', { '12': 6 }).ok).toBe(true);
    expect(parseEconomyValue('duel.rules', { ...R, costs: { ...R.costs, hof: 7 } }).ok).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS, type EconomyConfig } from './economy';
import {
  NO_SUBSCRIPTION,
  SIM_PROFILES,
  quantile,
  seasonRankGap,
  simulateRuns,
  seededRandom,
  simulatePlayer,
  simulateProfile,
  type SimWorld,
} from './sim-economy';

const world: SimWorld = {
  classicPool: { starter: 6600, bonus: 6650, combo: 2465, boss: 1047, final: 527, hof: 200 },
  shopPrice: 100,
  seasonDays: 91,
  seasonPlayDays: 84,
  seasons: true,
};
const regular = SIM_PROFILES[1]!;

describe('simulation de l’économie', () => {
  it('est reproductible avec la même graine', () => {
    const opts = { days: 60, players: 5, seed: 42, checkpoints: [30, 60] };
    expect(simulateProfile(regular, world, ECONOMY_DEFAULTS, opts)).toEqual(
      simulateProfile(regular, world, ECONOMY_DEFAULTS, opts),
    );
  });

  it('respecte le plafond hebdomadaire du recyclage', () => {
    // Sans boutique, forge, missions ni connexion : les éclats ne viennent que du recyclage.
    const eco: EconomyConfig = {
      ...ECONOMY_DEFAULTS,
      'shards.signup': 0,
      'shards.daily': { normal: 0, firstWeek: 0, firstWeekDays: 0 },
      'missions.daily': { count: 0, rerolls: 0, shards: 0 },
      'missions.weekly': { count: 0, shards: 0 },
      'pass.rewards': [],
    };
    const greedy = {
      ...regular,
      activeRate: 1,
      classicPacks: 200,
      shopPerWeek: 0,
      forge: 'none' as const,
    };
    const out = simulatePlayer(
      greedy,
      { ...world, seasons: false },
      eco,
      { days: 28, checkpoints: [7, 28] },
      seededRandom(1),
    );
    expect(out.shardsAt[7]).toBe(eco['recycle.weeklyCap']);
    expect(out.shardsAt[28]).toBe(4 * eco['recycle.weeklyCap']);
    expect(out.backlogAtEnd).toBeGreaterThan(0);
  });

  it('un joueur régulier finit le set de saison avant la fin de la saison', () => {
    const summary = simulateProfile(regular, world, ECONOMY_DEFAULTS, {
      days: 91,
      players: 20,
      seed: 7,
      checkpoints: [91],
    });
    expect(summary.seasons[0]!.finishedShare).toBeGreaterThan(0.9);
    expect(summary.seasons[0]!.finishedDay.median).toBeLessThan(84);
  });

  it('limite les fabrications de Hall of Fame à 1 par saison', () => {
    const rich = { ...ECONOMY_DEFAULTS, 'shards.signup': 100_000 };
    const out = simulatePlayer(
      regular,
      world,
      rich,
      { days: 182, checkpoints: [] },
      seededRandom(3),
    );
    expect(out.forged.hof).toBe(2);
    expect(out.forged.final).toBe(6);
  });
});

describe('profil abonné (chantier C2)', () => {
  const opts = { days: 91, players: 20, seed: 7, checkpoints: [91] };
  const base = () => simulateRuns(regular, world, ECONOMY_DEFAULTS, opts);

  it('sans avantage, mêmes résultats que sans abonnement', () => {
    expect(
      simulateRuns(regular, world, ECONOMY_DEFAULTS, { ...opts, subscription: NO_SUBSCRIPTION }),
    ).toEqual(base());
  });

  it('le pack lié quotidien remplit le classeur, ses doublons ne donnent que des éclats liés', () => {
    const sub = simulateRuns(regular, world, ECONOMY_DEFAULTS, {
      ...opts,
      subscription: { ...NO_SUBSCRIPTION, dailyBoundPack: 1 },
    });
    const b = base();
    const avg = (rs: typeof b, f: (r: (typeof b)[number]) => number) =>
      rs.reduce((a, r) => a + f(r), 0) / rs.length;
    expect(avg(sub, (r) => r.classicCompletion)).toBeGreaterThan(
      avg(b, (r) => r.classicCompletion),
    );
    expect(avg(sub, (r) => r.boundShards)).toBeGreaterThan(0);
    expect(avg(b, (r) => r.boundShards)).toBe(0);
  });

  it('un bonus d’XP fait passer les abonnés devant au classement de saison', () => {
    const sub = simulateRuns(regular, world, ECONOMY_DEFAULTS, {
      ...opts,
      subscription: { ...NO_SUBSCRIPTION, passXpBonus: 0.5 },
    });
    expect(seasonRankGap(sub, base(), 0)).toBeGreaterThan(0);
    expect(seasonRankGap(base(), base(), 0)).toBe(0);
  });
});

describe('quantile', () => {
  it('donne la médiane et gère une liste vide', () => {
    expect(quantile([5, 1, 3], 0.5)).toBe(3);
    expect(quantile([], 0.5)).toBeNull();
  });
});

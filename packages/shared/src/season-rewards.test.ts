import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import { fromParis } from './gameclock';
import {
  isParticipant,
  leaderboardEligible,
  rankFinishers,
  rankReward,
  reachedTiers,
  seasonTitle,
} from './season-rewards';

const start = fromParis(2026, 10, 19);
const tiers = ECONOMY_DEFAULTS['seasonSet.tiers'];

describe('paliers du set', () => {
  it('Bronze 50 %, Argent 80 %, Or 100 %', () => {
    expect(reachedTiers(163, 328, null, start, tiers).map((t) => t.key)).toEqual([]);
    expect(reachedTiers(164, 328, null, start, tiers).map((t) => t.key)).toEqual(['bronze']);
    expect(reachedTiers(263, 328, null, start, tiers).map((t) => t.key)).toEqual([
      'bronze',
      'silver',
    ]);
    const done = fromParis(2026, 12, 30);
    expect(reachedTiers(328, 328, done, start, tiers).map((t) => t.key)).toEqual([
      'bronze',
      'silver',
      'gold',
    ]);
  });

  it('Or rapide : set complet avant la fin de la semaine 8', () => {
    const fast = fromParis(2026, 12, 13, 23, 59);
    const late = fromParis(2026, 12, 14, 0, 0);
    expect(reachedTiers(328, 328, fast, start, tiers).map((t) => t.key)).toContain('goldFast');
    expect(reachedTiers(328, 328, late, start, tiers).map((t) => t.key)).not.toContain('goldFast');
  });
});

describe('classement', () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m));
  const old = new Date('2026-01-01');
  const young = new Date('2026-09-01');

  it('heure exacte, puis niveau du passe, puis ancienneté du compte', () => {
    const ranked = rankFinishers([
      { userId: 1, completedAt: at(5), passTier: 40, accountCreatedAt: old },
      { userId: 2, completedAt: at(1), passTier: 10, accountCreatedAt: young },
      { userId: 3, completedAt: at(1), passTier: 30, accountCreatedAt: young },
      { userId: 4, completedAt: at(1), passTier: 30, accountCreatedAt: old },
    ]);
    expect(ranked.map((r) => [r.userId, r.rank])).toEqual([
      [4, 1],
      [3, 2],
      [2, 3],
      [1, 4],
    ]);
  });

  it('anti-triche : compte d’avant la saison, email vérifié, pas sanctionné', () => {
    const ok = { createdAt: new Date('2026-10-01'), emailVerified: true, sanctioned: false };
    const rule = ECONOMY_DEFAULTS['season.leaderboard'];
    expect(leaderboardEligible(ok, start, rule)).toBe(true);
    expect(leaderboardEligible({ ...ok, createdAt: new Date('2026-10-20') }, start, rule)).toBe(
      false,
    );
    expect(leaderboardEligible({ ...ok, emailVerified: false }, start, rule)).toBe(false);
    expect(leaderboardEligible({ ...ok, sanctioned: true }, start, rule)).toBe(false);
  });

  it('anti-triche : ancienneté non exigée si la saison coupe la règle (S0 de la bêta)', () => {
    const late = { createdAt: new Date('2026-10-20'), emailVerified: true, sanctioned: false };
    const off = { requireAccountBeforeStart: false };
    expect(leaderboardEligible(late, start, off)).toBe(true);
    expect(leaderboardEligible({ ...late, emailVerified: false }, start, off)).toBe(false);
    expect(leaderboardEligible({ ...late, sanctioned: true }, start, off)).toBe(false);
  });

  it('récompenses : top 10, top 100, puis rangs en % des participants', () => {
    expect(rankReward(3, 5000, 'S1', ECONOMY_DEFAULTS)).toMatchObject({
      kind: 'top',
      title: 'Légende S1',
      collectionPacks: 5,
      holoNumber: 3,
    });
    expect(rankReward(42, 5000, 'S1', ECONOMY_DEFAULTS)).toMatchObject({
      title: 'Top 100 S1',
      holoNumber: 42,
    });
    expect(rankReward(150, 20000, 'S1', ECONOMY_DEFAULTS)).toMatchObject({
      kind: 'percent',
      title: 'Élite S1',
      topPercent: 1,
    });
    expect(rankReward(900, 20000, 'S1', ECONOMY_DEFAULTS)).toMatchObject({ title: 'Vétéran S1' });
    expect(rankReward(1800, 20000, 'S1', ECONOMY_DEFAULTS)).toMatchObject({
      title: null,
      topPercent: 10,
    });
    expect(rankReward(5000, 20000, 'S1', ECONOMY_DEFAULTS).kind).toBe('finisher');
  });
});

describe('participation et titres', () => {
  it('10 packs de saison et le palier 3 du passe (bêta, retours C)', () => {
    const rule = ECONOMY_DEFAULTS['season.participation'];
    expect(rule).toEqual({ seasonPacks: 10, passTier: 3 });
    expect(isParticipant({ packsOpened: 10, tier: 3 }, rule)).toBe(true);
    expect(isParticipant({ packsOpened: 9, tier: 40 }, rule)).toBe(false);
    expect(isParticipant({ packsOpened: 200, tier: 2 }, rule)).toBe(false);
  });

  it('le code de la saison dans les titres', () => {
    expect(seasonTitle('Maître de la saison {season}', 'S0')).toBe('Maître de la saison S0');
  });
});

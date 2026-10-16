import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  factionAccent,
  factionOf,
  factionPackPoints,
  factionStandings,
  generateFactionSet,
  needsExtension,
  seasonExportSchema,
  setDistributionIssues,
  simulationCheck,
  themeContrastIssues,
  timelineAlerts,
} from './season-planner';
import { ECONOMY_DEFAULTS } from './economy';

const d = (s: string) => new Date(s);

describe('frise des saisons', () => {
  const now = d('2026-11-01T12:00:00Z');
  it('signale chevauchement, trou et saison sans fin', () => {
    const alerts = timelineAlerts(
      [
        { code: 'S0', status: 'active', startsAt: d('2026-10-01'), endsAt: null },
        { code: 'S1', status: 'scheduled', startsAt: d('2027-01-01'), endsAt: d('2027-04-08') },
        { code: 'S2', status: 'scheduled', startsAt: d('2027-04-01'), endsAt: d('2027-07-01') },
        { code: 'S3', status: 'scheduled', startsAt: d('2027-07-11'), endsAt: d('2027-10-01') },
      ],
      now,
    );
    expect(alerts).toEqual([
      { kind: 'open_ended', a: 'S0', b: 'S1' },
      { kind: 'overlap', a: 'S1', b: 'S2' },
      { kind: 'gap', a: 'S2', b: 'S3', days: 10 },
    ]);
  });
  it('alerte à J−14 une saison pas programmée, critique à J−3', () => {
    const at = (days: number) =>
      timelineAlerts(
        [
          {
            code: 'S1',
            status: 'ready',
            startsAt: new Date(now.getTime() + days * 86_400_000),
            endsAt: null,
          },
        ],
        now,
      );
    expect(at(20)).toEqual([]);
    expect(at(10)).toEqual([{ kind: 'not_ready', code: 'S1', days: 10, critical: false }]);
    expect(at(2)[0]).toMatchObject({ critical: true });
  });
  it('prolonge la saison en cours si la suivante n’est pas programmée à J0', () => {
    const cur = { status: 'transition' as const, endsAt: d('2027-01-01') };
    const next = { status: 'ready' as const, startsAt: d('2027-01-01'), betaResetPending: false };
    expect(needsExtension(cur, next, d('2026-12-31'))).toBe(false);
    expect(needsExtension(cur, next, d('2027-01-01'))).toBe(true);
    expect(needsExtension(cur, { ...next, status: 'scheduled' }, d('2027-01-01'))).toBe(false);
    expect(
      needsExtension(
        cur,
        { ...next, status: 'scheduled', betaResetPending: true },
        d('2027-01-01'),
      ),
    ).toBe(true);
    expect(needsExtension(cur, null, d('2027-01-01'))).toBe(false);
  });
});

describe('liste de contrôle', () => {
  it('compare la répartition du set à la cible', () => {
    const target = ECONOMY_DEFAULTS['seasonSet.distribution'];
    expect(setDistributionIssues({ ...target }, target)).toEqual([]);
    expect(setDistributionIssues({ ...target, hof: 7 }, target)).toEqual(['hof : 7 au lieu de 8']);
  });
  it('simulation : dans la cible, hors cible, ou à relancer', () => {
    const target = ECONOMY_DEFAULTS['planner.simulationTarget'];
    const sim = {
      ranAt: '2026-10-16T10:00:00Z',
      profile: 'régulier',
      playDays: 84,
      medianFinishDay: 56,
      finishedShare: 0.7,
    };
    expect(simulationCheck(sim, target, null).ok).toBe(true);
    expect(simulationCheck({ ...sim, medianFinishDay: 80 }, target, null).ok).toBe(false);
    expect(simulationCheck(sim, target, d('2026-10-16T11:00:00Z')).detail).toMatch(/relancer/);
    expect(simulationCheck(null, target, null).ok).toBe(false);
  });
});

describe('thèmes', () => {
  it('calcule le contraste WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#e8f5e8', '#050a06')).toBeCloseTo(17.7, 1);
  });
  it('refuse un thème illisible', () => {
    expect(themeContrastIssues({})).toEqual([]);
    expect(themeContrastIssues({ parch: '#333333' })[0]).toMatch(/--parch sur --ink/);
  });
});

describe('factions', () => {
  it('range un jeu dans son camp ou en multiplateforme', () => {
    const f = ['nintendo', 'playstation', 'xbox', 'sega', 'pc'];
    expect(factionOf(['nintendo'], f)).toBe('nintendo');
    expect(factionOf(['nintendo', 'nintendo', 'mobile'], f)).toBe('nintendo');
    expect(factionOf(['playstation', 'xbox'], f)).toBe('multi');
  });
  it('génère un set avec ses quotas par camp', () => {
    const cands = Array.from({ length: 60 }, (_, i) => ({
      cardId: i + 1,
      score: 100 - i,
      families: [['nintendo'], ['sega'], ['pc', 'xbox']][i % 3]!,
    }));
    const distribution = { starter: 10, bonus: 5, combo: 3, boss: 1, final: 1, hof: 0 };
    const set = generateFactionSet(cands, { nintendo: 8, sega: 6, multi: 6 }, distribution);
    expect(set).toHaveLength(20);
    expect(set.filter((e) => e.faction === 'nintendo')).toHaveLength(8);
    expect(set.filter((e) => e.faction === 'multi')).toHaveLength(6);
    expect(set.map((e) => e.number)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // Chaque camp a son meilleur jeu dans les plus hautes raretés.
    expect(
      set
        .slice(0, 3)
        .map((e) => e.faction)
        .sort(),
    ).toEqual(['multi', 'nintendo', 'sega']);
  });
  it('compte les points et classe en moyenne par joueur actif', () => {
    const rules = ECONOMY_DEFAULTS['factions.points'];
    expect(factionPackPoints(rules, 2, false)).toBe(5);
    expect(factionPackPoints(rules, 2, true)).toBe(10);
    const s = factionStandings([
      { slug: 'sega', points: 300, activePlayers: 10 },
      { slug: 'nintendo', points: 1000, activePlayers: 50 },
    ]);
    expect(s.map((r) => [r.slug, r.average, r.rank])).toEqual([
      ['sega', 30, 1],
      ['nintendo', 20, 2],
    ]);
  });
});

describe('export d’une saison', () => {
  it('valide un export minimal et refuse un champ inconnu', () => {
    const base = {
      version: 1,
      code: 'S1',
      number: 1,
      name: 'PRESS START',
      startsAt: '2027-01-08T19:00:00+01:00',
      playDays: 84,
      transitionDays: 7,
      rules: { generator: 'copy', from: 'S0' },
      set: [{ gameId: 1020, number: 1, rarity: 'hof' }],
    };
    const parsed = seasonExportSchema.parse(base);
    expect(parsed.factions).toEqual([]);
    expect(parsed.requiresBetaReset).toBe(false);
    expect(seasonExportSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
});

describe('factionAccent', () => {
  it('garde une couleur assez claire et éclaircit une couleur sombre jusqu’à 4,5:1', () => {
    const ink = '#120e1a';
    expect(factionAccent('#4fe3d1', ink)).toBe('#4fe3d1');
    const sega = factionAccent('#1b3f8b', ink);
    expect(sega).not.toBe('#1b3f8b');
    expect(contrastRatio(sega, ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(factionAccent('#e60012', ink), ink)).toBeGreaterThanOrEqual(4.5);
  });
});

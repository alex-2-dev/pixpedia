import { describe, expect, it } from 'vitest';
import { DEFAULT_MISSION_POOL, MISSIONS, discoveryMission, pickMissions } from './missions';
import { parseEconomyValue } from './economy';

describe('missions', () => {
  it('tire 3 missions différentes, les mêmes pour le même joueur et le même jour', () => {
    const a = pickMissions('day', 3, '7:2026-10-15', {});
    expect(new Set(a.map((m) => m.code)).size).toBe(3);
    expect(pickMissions('day', 3, '7:2026-10-15', {}).map((m) => m.code)).toEqual(
      a.map((m) => m.code),
    );
    const other = pickMissions('day', 3, '8:2026-10-15', {}).map((m) => m.code);
    const days = ['2026-10-16', '2026-10-17', '2026-10-18'].map((d) =>
      pickMissions('day', 3, `7:${d}`, {})
        .map((m) => m.code)
        .join(),
    );
    // Les tirages varient d'un joueur et d'un jour à l'autre.
    expect(new Set([a.map((m) => m.code).join(), other.join(), ...days]).size).toBeGreaterThan(1);
  });

  it('remplace une mission par une autre, jamais par une déjà proposée', () => {
    const current = pickMissions('day', 3, 's', {}).map((m) => m.code);
    const [replacement] = pickMissions('day', 1, 's:reroll', {}, current);
    expect(current).not.toContain(replacement!.code);
  });

  it('ne demande jamais de payer ou d’acheter en boutique', () => {
    expect(
      MISSIONS.some((m) => /achet|payer|boutique/i.test(m.label) && m.period !== 'discovery'),
    ).toBe(false);
  });

  it('une mission découverte par jour pendant 7 jours, dans l’ordre', () => {
    expect(discoveryMission(0)!.code).toBe('disc_set');
    expect(discoveryMission(6)!.code).toBe('disc_open_20');
    expect(discoveryMission(7)).toBeNull();
    expect(discoveryMission(-1)).toBeNull();
  });

  it('compte les bons événements', () => {
    const combo = MISSIONS.find((m) => m.code === 'day_combo')!;
    expect(combo.progress({ type: 'card_revealed', rarity: 'boss', isNew: false })).toBe(1);
    expect(combo.progress({ type: 'card_revealed', rarity: 'bonus', isNew: true })).toBe(0);
    const open = MISSIONS.find((m) => m.code === 'week_open_100')!;
    expect(open.progress({ type: 'pack_opened', count: 7 })).toBe(7);
  });
});

describe('missions.pool (poids par saison)', () => {
  const flags = { FEATURE_SEASONS: true };
  it('ne tire jamais une mission de poids 0 ou absente', () => {
    const pool = [
      { code: 'day_open_10', weight: 1 },
      { code: 'day_combo', weight: 0 },
      { code: 'day_new_3', weight: 1 },
    ];
    for (let i = 0; i < 200; i++) {
      const codes = pickMissions('day', 3, `j${i}`, flags, [], pool).map((m) => m.code);
      expect(codes.sort()).toEqual(['day_new_3', 'day_open_10']);
    }
  });
  it('une mission de poids 4 sort bien plus souvent qu’une de poids 1', () => {
    const pool = DEFAULT_MISSION_POOL.map((m) =>
      m.code === 'day_recycle_10' ? { ...m, weight: 4 } : m,
    );
    let heavy = 0;
    let light = 0;
    for (let i = 0; i < 2000; i++) {
      const codes = pickMissions('day', 1, `j${i}`, flags, [], pool).map((m) => m.code);
      if (codes[0] === 'day_recycle_10') heavy++;
      if (codes[0] === 'day_open_10') light++;
    }
    expect(heavy).toBeGreaterThan(light * 2.5);
  });
  it('reste stable pour un même joueur et un même jour', () => {
    const a = pickMissions('week', 3, 'u1:2026-W42', flags).map((m) => m.code);
    const b = pickMissions('week', 3, 'u1:2026-W42', flags).map((m) => m.code);
    expect(a).toEqual(b);
  });
  it('le réglage refuse une mission inconnue ou une mission découverte', () => {
    expect(parseEconomyValue('missions.pool', [{ code: 'inconnue', weight: 1 }]).ok).toBe(false);
    expect(parseEconomyValue('missions.pool', [{ code: 'disc_set', weight: 1 }]).ok).toBe(false);
    expect(parseEconomyValue('missions.pool', DEFAULT_MISSION_POOL).ok).toBe(true);
  });
});

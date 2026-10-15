import { describe, expect, it } from 'vitest';
import { MISSIONS, discoveryMission, pickMissions } from './missions';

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

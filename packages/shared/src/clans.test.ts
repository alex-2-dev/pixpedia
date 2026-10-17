import { describe, expect, it } from 'vitest';
import {
  clanChestTier,
  clanCreateSchema,
  clanProgress,
  clanScore,
  nextLeader,
  pickClanObjectives,
} from './clans';
import { ECONOMY_DEFAULTS } from './economy';

const cfg = ECONOMY_DEFAULTS.clans;

describe('clans', () => {
  it('nom, tag, identité : listes fermées, tag en majuscules', () => {
    const ok = clanCreateSchema.safeParse({
      name: 'Les Rétro’Gamers',
      tag: 'rtg1',
      emblem: 'dragon',
      emblemColor: '#FF8A3D',
      motto: 'retro',
      recruit: 'request',
    });
    expect(ok.success && ok.data.tag).toBe('RTG1');
    const base = { emblem: 'dragon', emblemColor: '#FF8A3D', motto: 'retro', recruit: 'open' };
    expect(clanCreateSchema.safeParse({ ...base, name: 'ab', tag: 'ABC' }).success).toBe(false);
    expect(clanCreateSchema.safeParse({ ...base, name: 'Clan <b>', tag: 'ABC' }).success).toBe(
      false,
    );
    expect(clanCreateSchema.safeParse({ ...base, name: 'Clan', tag: 'AB' }).success).toBe(false);
    expect(
      clanCreateSchema.safeParse({ ...base, name: 'Clan', tag: 'ABC', motto: 'texte' }).success,
    ).toBe(false);
  });

  it('objectifs : 3 types différents, déterministes, cible selon la taille', () => {
    const a = pickClanObjectives(cfg, 7, '2026-10-19', 12);
    expect(a).toHaveLength(3);
    expect(new Set(a.map((o) => o.type)).size).toBe(3);
    expect(pickClanObjectives(cfg, 7, '2026-10-19', 12)).toEqual(a);
    const packs = pickClanObjectives(
      {
        ...cfg,
        objectivesPerWeek: 1,
        objectives: [{ type: 'packs_opened', perMember: 15, weight: 1 }],
      },
      1,
      'w',
      2,
    );
    // Petit clan : cible calculée sur 5 membres au moins.
    expect(packs).toEqual([{ type: 'packs_opened', target: 75 }]);
  });

  it('progression des objectifs selon les événements', () => {
    const events = [
      { type: 'pack_opened' as const, count: 3 },
      { type: 'card_revealed' as const, rarity: 'boss' as const, isNew: true },
      { type: 'card_revealed' as const, rarity: 'starter' as const, isNew: false },
      { type: 'duel_won' as const },
    ];
    expect(clanProgress('packs_opened', events)).toBe(3);
    expect(clanProgress('new_cards', events)).toBe(1);
    expect(clanProgress('boss_plus', events)).toBe(1);
    expect(clanProgress('duel_wins', events)).toBe(1);
  });

  it('coffre selon les objectifs remplis, classement, successeur du chef', () => {
    expect(clanChestTier(cfg, 0)).toBeNull();
    expect(clanChestTier(cfg, 2)?.clanPacks).toBe(1);
    expect(clanChestTier(cfg, 3)?.shards).toBe(100);
    expect(clanScore(cfg, 4, 1500)).toBe(550);
    const d = (s: string) => new Date(s);
    const members = [
      { id: 1, role: 'leader' as const, points: 99, joinedAt: d('2026-01-01') },
      { id: 2, role: 'member' as const, points: 50, joinedAt: d('2026-01-02') },
      { id: 3, role: 'officer' as const, points: 5, joinedAt: d('2026-03-01') },
      { id: 4, role: 'officer' as const, points: 5, joinedAt: d('2026-02-01') },
    ];
    expect(nextLeader(members)?.id).toBe(4);
    expect(nextLeader(members.filter((m) => m.role !== 'officer'))?.id).toBe(2);
    expect(nextLeader([members[0]!])).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { discordRoles } from './discord-roles';

const base = {
  linked: true,
  banned: false,
  seasons: [],
  duelRank: null,
  top100: false,
  hofCards: 0,
  clanLeader: false,
  faction: null,
};

describe('rôles Discord', () => {
  it('rien sans liaison, rien pour un compte banni', () => {
    expect(discordRoles({ ...base, linked: false })).toEqual([]);
    expect(discordRoles({ ...base, banned: true, top100: true })).toEqual([]);
  });
  it('joueur vérifié, saisons, duel, top 100, clan, faction', () => {
    expect(
      discordRoles({
        ...base,
        seasons: ['S0', 'S1'],
        duelRank: 'gold',
        top100: true,
        clanLeader: true,
        faction: 'sega',
      }),
    ).toEqual([
      'verified',
      'tester_s0',
      'pioneer_s1',
      'duel_gold',
      'top100',
      'clan_leader',
      'faction_sega',
    ]);
  });
  it('collectionneur Hall of Fame : le palier le plus haut seulement', () => {
    expect(discordRoles({ ...base, hofCards: 0 })).toEqual(['verified']);
    expect(discordRoles({ ...base, hofCards: 1 })).toContain('hof_1');
    expect(discordRoles({ ...base, hofCards: 49 })).toEqual(['verified', 'hof_10']);
    expect(discordRoles({ ...base, hofCards: 50 })).toEqual(['verified', 'hof_50']);
  });
});

import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import {
  activeCooldown,
  canLinkDiscord,
  canLinkTwitch,
  clanCountingMember,
  groupPick,
  isRankedAccount,
  linkedTradeOk,
  primaryChangesLeft,
} from './linked-accounts';

const cfg = ECONOMY_DEFAULTS.linkedAccounts;
const now = new Date('2026-10-19T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
const base = {
  discordId: 'D1',
  currentDiscordId: null,
  groupSize: 0,
  cooldown: null,
  twitchPeerGroups: [],
};

describe('comptes liés : liaison Discord', () => {
  it('jusqu’à 5 comptes par Discord', () => {
    expect(canLinkDiscord(cfg, { ...base, groupSize: 4 })).toBeNull();
    expect(canLinkDiscord(cfg, { ...base, groupSize: 5 })).toBe('link_group_full');
  });
  it('déjà dans ce groupe, ou dans un autre', () => {
    expect(canLinkDiscord(cfg, { ...base, currentDiscordId: 'D1', groupSize: 5 })).toBe('already');
    expect(canLinkDiscord(cfg, { ...base, currentDiscordId: 'D2' })).toBe('link_other_group');
  });
  it('délai de 30 jours après avoir délié', () => {
    const c29 = activeCooldown(cfg, [{ unlinkedAt: daysAgo(29), liftedAt: null }], now);
    expect(c29).not.toBeNull();
    expect(canLinkDiscord(cfg, { ...base, cooldown: c29 })).toBe('link_cooldown');
    expect(activeCooldown(cfg, [{ unlinkedAt: daysAgo(31), liftedAt: null }], now)).toBeNull();
    // Délai levé par un admin.
    expect(activeCooldown(cfg, [{ unlinkedAt: daysAgo(1), liftedAt: now }], now)).toBeNull();
  });
  it('Twitch partagé avec un autre groupe : refusé', () => {
    expect(canLinkDiscord(cfg, { ...base, twitchPeerGroups: ['D1'] })).toBeNull();
    expect(canLinkDiscord(cfg, { ...base, twitchPeerGroups: ['D2'] })).toBe('twitch_other_group');
    expect(canLinkDiscord(cfg, { ...base, twitchPeerGroups: [null] })).toBe('twitch_other_group');
  });
});

describe('comptes liés : liaison Twitch', () => {
  it('un Twitch sur deux groupes Discord : refusé', () => {
    expect(canLinkTwitch({ group: 'D1', peerGroups: [], cooldown: null })).toBeNull();
    expect(canLinkTwitch({ group: 'D1', peerGroups: ['D1'], cooldown: null })).toBeNull();
    expect(canLinkTwitch({ group: 'D1', peerGroups: ['D2'], cooldown: null })).toBe(
      'twitch_other_group',
    );
    expect(canLinkTwitch({ group: null, peerGroups: [null], cooldown: null })).toBe(
      'oauth_linked_elsewhere',
    );
    expect(canLinkTwitch({ group: 'D1', peerGroups: [], cooldown: now })).toBe('link_cooldown');
  });
});

describe('comptes liés : compte principal', () => {
  it('une fois par saison, libre hors saison', () => {
    expect(primaryChangesLeft(cfg, { seasonId: null, count: 0 }, 3)).toBe(1);
    expect(primaryChangesLeft(cfg, { seasonId: 3, count: 1 }, 3)).toBe(0);
    expect(primaryChangesLeft(cfg, { seasonId: 2, count: 1 }, 3)).toBe(1);
    expect(primaryChangesLeft(cfg, { seasonId: 3, count: 1 }, null)).toBe(Infinity);
  });
  it('seul le principal est classé', () => {
    expect(isRankedAccount(null)).toBe(true);
    expect(isRankedAccount({ isPrimary: true })).toBe(true);
    expect(isRankedAccount({ isPrimary: false })).toBe(false);
  });
});

describe('comptes liés : règles de jeu', () => {
  it('échanges : doublons seulement', () => {
    expect(linkedTradeOk([{ quantity: 2, given: 1 }])).toBe(true);
    expect(linkedTradeOk([{ quantity: 1, given: 1 }])).toBe(false);
    expect(linkedTradeOk([{ quantity: 3, given: 2 }])).toBe(true);
    expect(linkedTradeOk([{ quantity: 3, given: 1, lockedQuantity: 2 }])).toBe(false);
  });
  it('pronostics : le premier choix s’impose', () => {
    expect(groupPick([], 'a')).toEqual({ ok: true, pick: 'a' });
    expect(groupPick(['a'], 'a')).toEqual({ ok: true, pick: 'a' });
    expect(groupPick(['a'], 'b')).toEqual({ ok: false, pick: 'a' });
  });
  it('clans : seul le compte entré le premier compte', () => {
    expect(
      clanCountingMember([
        { userId: 5, joinedAt: daysAgo(2) },
        { userId: 3, joinedAt: daysAgo(5) },
      ]),
    ).toBe(3);
    expect(clanCountingMember([])).toBeNull();
  });
});

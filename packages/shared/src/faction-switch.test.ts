import { describe, expect, it } from 'vitest';
import { factionSwitchRefusal } from './faction-switch';

const base = {
  current: 'nintendo',
  target: 'sega',
  switches: 0,
  perSeason: 1,
  lockDays: 7,
  playEndsAt: new Date('2027-09-20T22:00:00Z'),
  now: new Date('2027-08-01T10:00:00Z'),
};

describe('changement de camp', () => {
  it('une fois par saison', () => {
    expect(factionSwitchRefusal(base)).toBe(null);
    expect(factionSwitchRefusal({ ...base, switches: 1 })).toBe('faction_switch_used');
  });
  it('bloqué les 7 derniers jours des packs', () => {
    expect(factionSwitchRefusal({ ...base, now: new Date('2027-09-13T21:00:00Z') })).toBe(null);
    expect(factionSwitchRefusal({ ...base, now: new Date('2027-09-14T10:00:00Z') })).toBe(
      'faction_switch_closed',
    );
  });
  it('pas de camp ou même camp : refus explicite', () => {
    expect(factionSwitchRefusal({ ...base, current: null })).toBe('faction_not_chosen');
    expect(factionSwitchRefusal({ ...base, target: 'nintendo' })).toBe('faction_same');
  });
});

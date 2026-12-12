import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import {
  preregPurgeAfter,
  preregSource,
  preregTiers,
  usernameStillReserved,
} from './preregistration';

const cfg = ECONOMY_DEFAULTS.preregistration;

describe('pré-inscription (D1)', () => {
  it('paliers : 25 badge, 50 pack, 100 dos de carte (12/12)', () => {
    expect(preregTiers(62, cfg).map((t) => [t.count, t.reached])).toEqual([
      [25, true],
      [50, true],
      [100, false],
    ]);
  });
  it('pseudo réservé jusqu’à 7 jours après l’ouverture', () => {
    expect(usernameStillReserved(cfg, new Date())).toBe(true);
    const open = { ...cfg, openedAt: '2027-01-10T10:00:00Z' };
    expect(usernameStillReserved(open, new Date('2027-01-17T09:59:00Z'))).toBe(true);
    expect(usernameStillReserved(open, new Date('2027-01-17T10:01:00Z'))).toBe(false);
  });
  it('effacement 6 mois après l’ouverture ; source suivie', () => {
    expect(preregPurgeAfter(cfg)).toBe(null);
    expect(preregPurgeAfter({ ...cfg, openedAt: '2027-01-10T10:00:00Z' })?.toISOString()).toBe(
      '2027-07-10T10:00:00.000Z',
    );
    expect(preregSource('discord', false)).toBe('discord');
    expect(preregSource('pub', false)).toBe('direct');
    expect(preregSource('discord', true)).toBe('referral');
  });
});

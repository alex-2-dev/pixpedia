import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS } from './economy';
import {
  REFERRAL_CODE_RE,
  makeReferralCode,
  referralActive,
  referralRisk,
  referralTiers,
} from './referral';

const cfg = ECONOMY_DEFAULTS.referral;
const d = (s: string) => new Date(s);

describe('parrainage', () => {
  it('code personnel lisible', () => {
    let i = 0;
    const code = makeReferralCode(() => i++ % 31);
    expect(code).toMatch(REFERRAL_CODE_RE);
    expect(REFERRAL_CODE_RE.test('ABCD0OIL')).toBe(false);
  });

  it('validation : 7 jours d’ancienneté et 5 jours avec un pack ouvert', () => {
    const days = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-05', '2026-10-06'];
    expect(referralActive(cfg, d('2026-10-01'), days, d('2026-10-08'))).toBe(true);
    expect(referralActive(cfg, d('2026-10-01'), days, d('2026-10-06'))).toBe(false);
    expect(referralActive(cfg, d('2026-10-01'), days.slice(0, 4), d('2026-10-20'))).toBe(false);
    expect(
      referralActive(cfg, d('2026-10-01'), [...days.slice(0, 4), '2026-10-04'], d('2026-10-20')),
    ).toBe(true);
  });

  it('anti-abus et paliers', () => {
    expect(referralRisk(cfg, true, 0)).toBe('same_device');
    expect(referralRisk(cfg, false, 3)).toBe('ok');
    expect(referralRisk(cfg, false, 4)).toBe('review');
    expect(referralTiers(cfg, 10).map((t) => t.count)).toEqual([3, 10]);
  });
});

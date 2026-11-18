import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS, parseEconomyValue } from './economy';
import { fromParis } from './gameclock';
import {
  ageFromBirthMonth,
  checkPurchase,
  formatEuros,
  octetsToRevoke,
  parseBirthMonth,
  spendingReminder,
  startOfParisMonth,
  type PurchaseCheck,
} from './payments';

const now = fromParis(2026, 11, 18, 20);
const caps = ECONOMY_DEFAULTS['payments.caps'];
const bundles = ECONOMY_DEFAULTS['payments.bundles'];
const base: PurchaseCheck = {
  bundle: bundles[1],
  countryCode: 'FR',
  birth: { year: 1990, month: 5 },
  parentalConsent: false,
  withdrawalWaiver: true,
  blocked: false,
  groupSpentCents: 0,
  groupHasMinor: false,
  caps,
  now,
};

describe('Octets : règles de paiement', () => {
  it('lots de départ : bonus modéré, prix TTC', () => {
    expect(bundles.map((b) => [b.octets, formatEuros(b.cents)])).toEqual([
      [100, '0,99 €'],
      [520, '4,99 €'],
      [1080, '9,99 €'],
      [2200, '19,99 €'],
    ]);
    // Bonus par rapport au lot de base (100 pour 0,99 €) : 10 % au plus.
    for (const b of bundles) expect(b.octets / (b.cents / 0.99)).toBeLessThanOrEqual(1.1 + 1e-9);
    expect(parseEconomyValue('payments.caps', caps).ok).toBe(true);
  });

  it('âge depuis le mois de naissance : l’anniversaire compte le mois suivant', () => {
    expect(ageFromBirthMonth({ year: 2008, month: 10 }, now)).toBe(18);
    expect(ageFromBirthMonth({ year: 2008, month: 11 }, now)).toBe(17);
    expect(ageFromBirthMonth({ year: 2008, month: 12 }, now)).toBe(17);
    expect(parseBirthMonth('2008-11', now)).toEqual({ year: 2008, month: 11 });
    expect(parseBirthMonth('2026-12', now)).toBeNull();
    expect(parseBirthMonth('2008-13', now)).toBeNull();
    expect(parseBirthMonth('11/2008', now)).toBeNull();
  });

  it('refus dans l’ordre : pays, blocage, âge, accord parental, renonciation', () => {
    expect(checkPurchase({ ...base, bundle: undefined })).toEqual({
      ok: false,
      reason: 'unknown_bundle',
    });
    expect(checkPurchase({ ...base, countryCode: 'BE' })).toEqual({ ok: false, reason: 'country' });
    expect(checkPurchase({ ...base, blocked: true })).toEqual({ ok: false, reason: 'blocked' });
    expect(checkPurchase({ ...base, birth: null })).toEqual({
      ok: false,
      reason: 'birth_month_required',
    });
    expect(checkPurchase({ ...base, birth: { year: 2012, month: 1 } })).toEqual({
      ok: false,
      reason: 'too_young',
    });
    const minor = { ...base, birth: { year: 2009, month: 1 } };
    expect(checkPurchase(minor)).toEqual({ ok: false, reason: 'parental_consent_required' });
    expect(checkPurchase({ ...base, withdrawalWaiver: false })).toEqual({
      ok: false,
      reason: 'withdrawal_waiver_required',
    });
    expect(checkPurchase({ ...minor, parentalConsent: true })).toEqual({ ok: true, minor: true });
    expect(checkPurchase(base)).toEqual({ ok: true, minor: false });
  });

  it('plafonds : 30 € pour les moins de 18 ans (tout le groupe), 200 € pour tous', () => {
    const minor = { ...base, birth: { year: 2009, month: 1 }, parentalConsent: true };
    expect(checkPurchase({ ...minor, groupSpentCents: 2600 })).toEqual({
      ok: false,
      reason: 'cap_minor',
    });
    expect(checkPurchase({ ...minor, groupSpentCents: 2000 })).toEqual({ ok: true, minor: true });
    // Majeur, mais un compte mineur dans le groupe : plafond mineur.
    expect(checkPurchase({ ...base, groupHasMinor: true, groupSpentCents: 2600 })).toEqual({
      ok: false,
      reason: 'cap_minor',
    });
    expect(checkPurchase({ ...base, bundle: bundles[3], groupSpentCents: 18100 })).toEqual({
      ok: false,
      reason: 'cap_monthly',
    });
    expect(checkPurchase({ ...base, bundle: bundles[3], groupSpentCents: 18000 }).ok).toBe(true);
    expect(spendingReminder(4999, caps)).toBe(false);
    expect(spendingReminder(5000, caps)).toBe(true);
  });

  it('remboursement : Octets retirés au prorata, arrondis au-dessus', () => {
    expect(octetsToRevoke(520, 499, 499)).toBe(520);
    expect(octetsToRevoke(520, 499, 600)).toBe(520);
    expect(octetsToRevoke(520, 499, 250)).toBe(261);
    expect(octetsToRevoke(520, 499, 0)).toBe(0);
  });

  it('mois calendaire à l’heure de Paris', () => {
    expect(startOfParisMonth(now).toISOString()).toBe(fromParis(2026, 11, 1, 0).toISOString());
    // 30/11 à 23 h 30 (Paris) : encore novembre.
    expect(startOfParisMonth(fromParis(2026, 11, 30, 23, 30)).toISOString()).toBe(
      fromParis(2026, 11, 1, 0).toISOString(),
    );
  });
});

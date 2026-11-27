import { describe, expect, it } from 'vitest';
import {
  AD_PLACES,
  AD_UNITS,
  AD_REWARD_KINDS,
  rewardedCap,
  GOOGLE_TCF_VENDOR,
  adMode,
  adsForbiddenAt,
  canStartRewarded,
  duelEndShowsAd,
  gptPrivacy,
  servesAds,
  isAdPlace,
  isMinorForAds,
  rewardClaimCheck,
  type TcData,
} from './ads';
import { fromParis } from './gameclock';

const now = fromParis(2026, 11, 27, 12);
const tc = (purposes: number[], google = true, status = 'useractioncomplete'): TcData => ({
  gdprApplies: true,
  eventStatus: status,
  purpose: { consents: Object.fromEntries(purposes.map((p) => [String(p), true])) },
  vendor: { consents: { [String(GOOGLE_TCF_VENDOR)]: google } },
});

describe('publicités : règles', () => {
  it('rien avant le choix du joueur', () => {
    expect(adMode(null, false)).toBe('wait');
    expect(adMode(tc([1, 3, 4], true, 'cmpuishown'), false)).toBe('wait');
  });

  it('refus du stockage ou de Google : aucune pub', () => {
    expect(adMode(tc([]), false)).toBe('none');
    expect(adMode(tc([3, 4]), false)).toBe('none');
    expect(adMode(tc([1, 3, 4], false), false)).toBe('none');
  });

  it('sans personnalisation, ou mineur : non personnalisé', () => {
    expect(adMode(tc([1]), false)).toBe('npa');
    expect(adMode(tc([1, 3]), false)).toBe('npa');
    expect(adMode(tc([1, 3, 4]), true)).toBe('npa');
    expect(adMode(tc([1, 3, 4], true, 'tcloaded'), false)).toBe('personalized');
    expect(gptPrivacy('npa', true)).toEqual({
      nonPersonalizedAds: true,
      underAgeOfConsent: true,
      limitedAds: false,
    });
    expect(gptPrivacy('personalized', false).nonPersonalizedAds).toBe(false);
  });

  it('âge inconnu ou moins de 18 ans : mineur', () => {
    expect(isMinorForAds(null, now)).toBe(true);
    expect(isMinorForAds('2009-01', now)).toBe(true);
    expect(isMinorForAds('1990-05', now)).toBe(false);
    expect(isMinorForAds('2008-10', now)).toBe(false);
    expect(isMinorForAds('2008-11', now)).toBe(true);
  });

  it('emplacements autorisés et écrans interdits', () => {
    expect(Object.keys(AD_PLACES)).toEqual([
      'home',
      'codex',
      'catalogue',
      'sets',
      'albums',
      'duel_end',
      'leaderboard',
      'profile',
    ]);
    // Chaque emplacement vise un bloc Ad Manager connu.
    for (const spec of Object.values(AD_PLACES)) expect(AD_UNITS).toContain(spec.unit);
    expect(isAdPlace('home')).toBe(true);
    expect(isAdPlace('ouverture')).toBe(false);
    for (const p of ['/ouverture', '/octets', '/achats', '/cgv', '/admin/paiements'])
      expect(adsForbiddenAt(p), p).toBe(true);
    for (const p of ['/', '/codex', '/combat', '/saison']) expect(adsForbiddenAt(p), p).toBe(false);
    // Fin de duel : classé ou amical terminé seulement ; jamais le tutoriel, un bot ou en cours.
    expect(duelEndShowsAd('ranked', true)).toBe(true);
    expect(duelEndShowsAd('friendly', true)).toBe(true);
    expect(duelEndShowsAd('ranked', false)).toBe(false);
    expect(duelEndShowsAd('tutorial', true)).toBe(false);
    expect(duelEndShowsAd('bot', true)).toBe(false);
  });

  it('pub récompensée : plafond du jour, jeton ni trop tôt ni trop tard', () => {
    expect(canStartRewarded(1, 2)).toBe(true);
    expect(canStartRewarded(2, 2)).toBe(false);
    const start = new Date(now.getTime());
    expect(rewardClaimCheck(start, new Date(now.getTime() + 10_000), 15)).toBe('too_early');
    expect(rewardClaimCheck(start, new Date(now.getTime() + 20_000), 15)).toBe('ok');
    expect(rewardClaimCheck(start, new Date(now.getTime() + 601_000), 15)).toBe('expired');
  });
});

describe('aperçu des admins (pubs limitées)', () => {
  it('pubs limitées, non personnalisées, servies', () => {
    expect(gptPrivacy('preview', false)).toEqual({
      nonPersonalizedAds: true,
      underAgeOfConsent: false,
      limitedAds: true,
    });
    expect(servesAds('preview')).toBe(true);
    expect(servesAds('wait')).toBe(false);
    expect(servesAds('none')).toBe(false);
  });
});

describe('pubs récompensées par type (27/11)', () => {
  it('chaque type a son plafond, réglé dans ads.rewarded', () => {
    const rule = { perDay: 3, minSeconds: 15, missionReroll: 1, loginDouble: 1 };
    expect(AD_REWARD_KINDS.map((k) => rewardedCap(rule, k))).toEqual([3, 1, 1]);
  });
});

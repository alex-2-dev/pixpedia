import type { EconomyConfig } from './economy';

/** Parrainage (lot 8, spec §22). Réglages : clé `referral` d'`economy_config`. */
export type ReferralConfig = EconomyConfig['referral'];

/** Code personnel : 8 caractères sans ambiguïté (ni 0/O, ni 1/I/L). */
export const REFERRAL_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeReferralCode(randomInt: (max: number) => number): string {
  return Array.from(
    { length: 8 },
    () => REFERRAL_ALPHABET[randomInt(REFERRAL_ALPHABET.length)],
  ).join('');
}
export const REFERRAL_CODE_RE = /^[A-HJ-KMNP-Z2-9]{8}$/;

/**
 * Le filleul est-il validé ? Au moins `activeDays` jours (de Paris) avec un pack ouvert,
 * comptés sur ses `windowDays` premiers jours… ou plus tard : la validation n'expire pas, il
 * faut seulement 7 jours d'ancienneté et 5 jours actifs.
 */
export function referralActive(
  cfg: ReferralConfig,
  signedUpAt: Date,
  activeDayKeys: readonly string[],
  now: Date,
): boolean {
  const old = now.getTime() - signedUpAt.getTime() >= cfg.windowDays * 86_400_000;
  return old && new Set(activeDayKeys).size >= cfg.activeDays;
}

export type ReferralRisk = 'ok' | 'same_device' | 'review';

/**
 * Anti-abus (§22.3) : même appareil que le parrain = refus ; plus de `sameIpReview` filleuls
 * inscrits depuis la même adresse que ce filleul = revue manuelle (une adresse seule ne bloque
 * pas : frères, sœurs, colocs).
 */
export function referralRisk(
  cfg: ReferralConfig,
  sharedDevice: boolean,
  sameIpReferees: number,
): ReferralRisk {
  if (sharedDevice) return 'same_device';
  if (sameIpReferees > cfg.sameIpReview) return 'review';
  return 'ok';
}

/** Paliers de cosmétiques atteints avec `validated` filleuls validés (jamais plafonnés). */
export function referralTiers(cfg: ReferralConfig, validated: number) {
  return cfg.tiers.filter((t) => validated >= t.count);
}

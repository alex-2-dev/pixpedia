import type { EconomyConfig } from './economy';

type PreregConfig = EconomyConfig['preregistration'];

/** Sources suivies dans le dashboard (lien d'où vient la pré-inscription). */
export const PREREG_SOURCES = ['direct', 'discord', 'twitch', 'referral'] as const;
export type PreregSource = (typeof PREREG_SOURCES)[number];

export function preregSource(raw: string | null | undefined, hasReferral: boolean): PreregSource {
  if (hasReferral) return 'referral';
  return (PREREG_SOURCES as readonly string[]).includes(raw ?? '')
    ? (raw as PreregSource)
    : 'direct';
}

/** Paliers communautaires atteints avec `count` pré-inscrits confirmés. */
export function preregTiers(count: number, cfg: PreregConfig) {
  return [...cfg.tiers]
    .sort((a, b) => a.count - b.count)
    .map((t) => ({ ...t, reached: count >= t.count }));
}

/**
 * Pseudo réservé par une pré-inscription confirmée : jusqu'à `reserveDays` jours après
 * l'ouverture (toujours réservé tant que le jeu n'est pas ouvert).
 */
export function usernameStillReserved(cfg: PreregConfig, now: Date): boolean {
  if (!cfg.openedAt) return true;
  return now.getTime() < new Date(cfg.openedAt).getTime() + cfg.reserveDays * 86_400_000;
}

/** Date après laquelle une pré-inscription sans compte est effacée (RGPD), `null` avant l'ouverture. */
export function preregPurgeAfter(cfg: PreregConfig): Date | null {
  if (!cfg.openedAt) return null;
  const d = new Date(cfg.openedAt);
  d.setUTCMonth(d.getUTCMonth() + cfg.purgeMonths);
  return d;
}

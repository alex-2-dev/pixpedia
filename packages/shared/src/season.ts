import type { EconomyConfig } from './economy';
import { fromParis, nextParisMidnight, parisParts } from './gameclock';

/**
 * Règles pures des saisons (spec §26.3, §26.8) : stock quotidien de packs de saison, protection
 * anti-doublon, passe. Tout se calcule à l'heure de Paris, à la demande (pas de job par joueur).
 */

export interface SeasonWindow {
  startsAt: Date;
  /** `null` : saison sans date de fin. */
  playEndsAt: Date | null;
}

export interface DailyStock {
  /** Packs de saison arrivés aujourd'hui et pas encore ouverts (disparaissent à minuit). */
  available: number;
  /** Arrivés aujourd'hui (créneaux passés pendant la saison). */
  arrived: number;
  /** Prochain pack, `null` s'il n'y en a plus avant la fin des packs de saison. */
  nextAt: Date | null;
  /** Fin du stock du jour : minuit, ou la fin des packs de saison si elle vient avant. */
  expiresAt: Date;
}

/** Stock du jour : 1 pack à chaque créneau (0 h, 6 h, 12 h, 18 h), pendant la saison. */
export function seasonDailyStock(
  hours: readonly number[],
  window: SeasonWindow,
  openedToday: number,
  now: Date,
): DailyStock {
  const p = parisParts(now);
  const midnight = nextParisMidnight(now);
  const inSeason = (t: Date) =>
    t >= window.startsAt && (window.playEndsAt === null || t < window.playEndsAt);
  const slots = [...hours].sort((a, b) => a - b).map((h) => fromParis(p.year, p.month, p.day, h));
  // Jour d'ouverture (décision du 16/10) : un pack de saison dès l'ouverture, même entre deux
  // créneaux (une saison lancée à 19 h n'attend pas minuit).
  const start = parisParts(window.startsAt);
  if (
    start.year === p.year &&
    start.month === p.month &&
    start.day === p.day &&
    !slots.some((t) => t.getTime() === window.startsAt.getTime())
  ) {
    slots.push(window.startsAt);
    slots.sort((a, b) => a.getTime() - b.getTime());
  }
  const arrived = slots.filter((t) => t <= now && inSeason(t)).length;
  const tomorrow = parisParts(midnight);
  const upcoming = [
    ...slots.filter((t) => t > now),
    ...[...hours]
      .sort((a, b) => a - b)
      .map((h) => fromParis(tomorrow.year, tomorrow.month, tomorrow.day, h)),
  ].find((t) => inSeason(t));
  return {
    available: Math.max(0, arrived - openedToday),
    arrived,
    nextAt: upcoming ?? null,
    expiresAt: window.playEndsAt && window.playEndsAt < midnight ? window.playEndsAt : midnight,
  };
}

/**
 * Protection anti-doublon (§26.3) : cartes forcément manquantes dans le 1er pack de saison du
 * jour, selon l'avancement du set (0 à 1).
 */
export function forcedMissingCards(
  completion: number,
  rules: EconomyConfig['seasonPack.antiDuplicate'],
): number {
  let n = 0;
  for (const r of rules) if (completion * 100 >= r.fromPercent) n = Math.max(n, r.missingCards);
  return n;
}

/** Palier du passe pour une quantité d'XP (40 au plus). */
export function passTier(
  xp: number,
  eco: Pick<EconomyConfig, 'pass.tiers' | 'pass.xpPerTier'>,
): number {
  return Math.min(eco['pass.tiers'], Math.floor(xp / eco['pass.xpPerTier']));
}

/** Packs bonus gagnés après le dernier palier (1 tous les 300 XP, 10 au plus). */
export function overflowPacks(
  xp: number,
  eco: Pick<EconomyConfig, 'pass.tiers' | 'pass.xpPerTier' | 'pass.overflow'>,
): number {
  const over = xp - eco['pass.tiers'] * eco['pass.xpPerTier'];
  if (over <= 0) return 0;
  return Math.min(eco['pass.overflow'].maxPacks, Math.floor(over / eco['pass.overflow'].xpPerPack));
}

/**
 * Retour #20 : où en est le joueur des packs bonus après le dernier palier (gagnés, plafond,
 * XP avant le suivant, `null` une fois le plafond atteint). `null` avant le dernier palier.
 */
export function overflowStatus(
  xp: number,
  eco: Pick<EconomyConfig, 'pass.tiers' | 'pass.xpPerTier' | 'pass.overflow'>,
): { earned: number; max: number; nextIn: number | null } | null {
  const over = xp - eco['pass.tiers'] * eco['pass.xpPerTier'];
  if (over < 0) return null;
  const { xpPerPack, maxPacks } = eco['pass.overflow'];
  const earned = overflowPacks(xp, eco);
  return {
    earned,
    max: maxPacks,
    nextIn: earned >= maxPacks ? null : (earned + 1) * xpPerPack - over,
  };
}

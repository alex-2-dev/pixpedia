/**
 * Abonnement Pixpedia+ (12/12) : règles pures. L'abonnement donne des Octets chaque mois payé,
 * aucune pub, un badge, une vitrine plus grande et (lot fermé) un pack quotidien en cartes
 * LIÉES. Jamais de carte revendable obtenue au hasard contre de l'argent (règle JONUM).
 */
import type { EconomyConfig } from './economy';
import { SHOWCASE_SIZE } from './community';
import { nextParisMidnight, startOfParisDay } from './gameclock';

export const SUBSCRIPTION_NAME = 'Pixpedia+';
/** Code des paiements d'abonnement dans `payments.bundle_code` (un par facture). */
export const SUBSCRIPTION_BUNDLE_CODE = 'pixpedia-plus';
/** Type de pack du pack abonné quotidien (`pack_types.code`). */
export const SUBSCRIBER_PACK_CODE = 'subscriber';

/** Statuts Stripe d'un abonnement, tels qu'enregistrés dans `subscriptions.status`. */
export const SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export interface SubscriptionState {
  status: string;
  /** Fin de la période payée (la dernière facture payée la repousse). */
  paidUntil: Date | null;
}

/**
 * Avantages actifs : une période payée qui court encore. Une résiliation en fin de période
 * garde les avantages jusqu'à `paidUntil` ; un arrêt immédiat (contestation, pays) la ramène à
 * maintenant. Un paiement en retard (`past_due`) ne prolonge rien : seule la facture payée compte.
 */
export function subscriptionActive(s: SubscriptionState | null | undefined, now: Date): boolean {
  if (!s?.paidUntil) return false;
  if (s.status === 'incomplete' || s.status === 'incomplete_expired') return false;
  return s.paidUntil.getTime() > now.getTime();
}

/** Nombre d'emplacements de la vitrine : 6, ou le réglage des abonnés. */
export function showcaseSizeFor(subscriber: boolean, eco: Pick<EconomyConfig, 'subscription'>) {
  return subscriber ? Math.max(SHOWCASE_SIZE, eco.subscription.showcaseSize) : SHOWCASE_SIZE;
}

/** Un abonnement en cours bloque un deuxième abonnement (statuts encore vivants chez Stripe). */
export function subscriptionBlocksNew(status: string | null | undefined): boolean {
  return (
    status === 'active' || status === 'trialing' || status === 'past_due' || status === 'unpaid'
  );
}

/** Case à cocher avant l'abonnement : exécution immédiate et renonciation à la rétractation. */
export const SUBSCRIPTION_WAIVER_TEXT =
  'Je demande l’accès immédiat à Pixpedia+ et à mes Octets du mois, et je renonce expressément à mon droit de rétractation de 14 jours (article L221-28 du Code de la consommation). Je peux résilier à tout moment : l’abonnement s’arrête à la fin du mois payé.';

/**
 * Pack abonné (15/12) : `dailyPacks` par jour (heure de Paris), au moins `packIntervalHours`
 * entre deux ouvertures (l'écart compte aussi par-dessus minuit). Les packs d'un jour non ouverts
 * ne s'accumulent pas. `openings` = heures d'ouverture des packs abonnés, dans n'importe quel ordre.
 */
export function subscriberPackSlot(
  openings: readonly Date[],
  now: Date,
  rule: Pick<EconomyConfig['subscription'], 'dailyPacks' | 'packIntervalHours'>,
): { available: boolean; usedToday: number; left: number; nextAt: Date | null } {
  const dayStart = startOfParisDay(now).getTime();
  const usedToday = openings.filter((d) => d.getTime() >= dayStart && d <= now).length;
  const left = Math.max(0, rule.dailyPacks - usedToday);
  if (left === 0) return { available: false, usedToday, left, nextAt: nextParisMidnight(now) };
  const last = Math.max(...openings.filter((d) => d <= now).map((d) => d.getTime()), -Infinity);
  const gapEnd = last + rule.packIntervalHours * 3_600_000;
  if (gapEnd > now.getTime())
    return { available: false, usedToday, left, nextAt: new Date(gapEnd) };
  return { available: true, usedToday, left, nextAt: null };
}

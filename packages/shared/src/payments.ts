/**
 * Octets, la monnaie payante (chantier B) : règles pures. Les Octets n'achètent que des objets
 * fixes (jamais de pack ni rien d'aléatoire), ne se convertissent jamais (euros, éclats, jetons,
 * Pixels, coins) et ne se transfèrent pas entre joueurs.
 */
import type { EconomyConfig } from './economy';
import { fromParis, parisParts } from './gameclock';

/** Nom affiché de la monnaie payante. */
export const OCTETS_LABEL = 'Octets';

/** Motifs du journal (`currency_ledger.reason`) autorisés pour les Octets, et eux seuls. */
export const OCTETS_LEDGER_REASONS = [
  'purchase',
  'spend',
  'refund',
  'dispute',
  'dispute_won',
  'admin',
  /** Octets du mois de l'abonnement Pixpedia+ (une fois par facture payée). */
  'subscription',
] as const;
export type OctetsLedgerReason = (typeof OCTETS_LEDGER_REASONS)[number];

/** Âge minimal du jeu (inscription) et majorité (plafond protecteur en dessous). */
export const MIN_PLAYER_AGE = 15;
export const ADULT_AGE = 18;

export type Bundle = EconomyConfig['payments.bundles'][number];
export type PaymentCaps = EconomyConfig['payments.caps'];

/** Prix affiché (TTC) : « 4,99 € ». */
export const formatEuros = (cents: number) =>
  `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Mois de naissance au format « AAAA-MM » : refus d'une date future ou trop ancienne. */
export function parseBirthMonth(value: string, now: Date): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const p = parisParts(now);
  if (month < 1 || month > 12 || year < p.year - 120) return null;
  if (year > p.year || (year === p.year && month > p.month)) return null;
  return { year, month };
}

/**
 * Âge révolu à une date, à partir du seul mois de naissance : par prudence, l'anniversaire
 * compte comme passé seulement le mois suivant (né le dernier jour du mois).
 */
export function ageFromBirthMonth(birth: { year: number; month: number }, now: Date): number {
  const p = parisParts(now);
  let age = p.year - birth.year;
  if (p.month <= birth.month) age -= 1;
  return age;
}

export const isMinor = (birth: { year: number; month: number }, now: Date) =>
  ageFromBirthMonth(birth, now) < ADULT_AGE;

/** Début du mois calendaire (heure de Paris) : les plafonds se comptent par mois. */
export function startOfParisMonth(now: Date): Date {
  const p = parisParts(now);
  return fromParis(p.year, p.month, 1, 0);
}

export type PurchaseRefusal =
  | 'payments_closed'
  | 'country'
  | 'birth_month_required'
  | 'too_young'
  | 'parental_consent_required'
  | 'withdrawal_waiver_required'
  | 'blocked'
  | 'cap_minor'
  | 'cap_monthly'
  | 'unknown_bundle';

export interface PurchaseCheck {
  bundle: Bundle | undefined;
  /** Pays du compte (déclaré à l'inscription). */
  countryCode: string;
  birth: { year: number; month: number } | null;
  parentalConsent: boolean;
  withdrawalWaiver: boolean;
  blocked: boolean;
  /** Déjà payé ce mois-ci par tout le groupe de comptes liés (centimes TTC). */
  groupSpentCents: number;
  /** Un compte du groupe a moins de 18 ans : plafond mineur pour tout le groupe. */
  groupHasMinor: boolean;
  caps: PaymentCaps;
  now: Date;
}

/** Peut-on lancer ce paiement ? Le premier refus rencontré, dans l'ordre affiché au joueur. */
export function checkPurchase(
  c: PurchaseCheck,
): { ok: true; minor: boolean } | { ok: false; reason: PurchaseRefusal } {
  if (!c.bundle) return { ok: false, reason: 'unknown_bundle' };
  if (c.countryCode.toUpperCase() !== 'FR') return { ok: false, reason: 'country' };
  if (c.blocked) return { ok: false, reason: 'blocked' };
  if (!c.birth) return { ok: false, reason: 'birth_month_required' };
  const age = ageFromBirthMonth(c.birth, c.now);
  if (age < MIN_PLAYER_AGE) return { ok: false, reason: 'too_young' };
  const minor = age < ADULT_AGE;
  if (minor && !c.parentalConsent) return { ok: false, reason: 'parental_consent_required' };
  if (!c.withdrawalWaiver) return { ok: false, reason: 'withdrawal_waiver_required' };
  const after = c.groupSpentCents + c.bundle.cents;
  if ((minor || c.groupHasMinor) && after > c.caps.minorMonthlyCents)
    return { ok: false, reason: 'cap_minor' };
  if (after > c.caps.monthlyCents) return { ok: false, reason: 'cap_monthly' };
  return { ok: true, minor };
}

/** Rappel « tu as dépensé X € ce mois-ci » à partir du seuil. */
export const spendingReminder = (spentCents: number, caps: PaymentCaps) =>
  spentCents >= caps.reminderCents;

/**
 * Octets à retirer pour un remboursement (total ou partiel) : au prorata du montant
 * remboursé, arrondi au-dessus (un remboursement ne laisse jamais d'Octets en trop).
 */
export function octetsToRevoke(octets: number, cents: number, refundedCents: number): number {
  if (cents <= 0 || refundedCents <= 0) return 0;
  if (refundedCents >= cents) return octets;
  return Math.min(octets, Math.ceil((octets * refundedCents) / cents));
}

/** Texte de la renonciation au droit de rétractation (case, page Stripe, email). */
export const WITHDRAWAL_WAIVER_TEXT =
  'Je demande la livraison immédiate de mes Octets et je renonce expressément à mon droit de rétractation de 14 jours (article L221-28 du Code de la consommation).';

/** Texte de l'accord parental (moins de 18 ans). */
export const PARENTAL_CONSENT_TEXT =
  'J’ai moins de 18 ans et j’ai l’accord de mes parents (ou de mon représentant légal) pour cet achat.';

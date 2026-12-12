import { and, eq, sql } from 'drizzle-orm';
import type Stripe from 'stripe';
import {
  currencyLedger,
  paymentAttempts,
  payments,
  stripeEvents,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  PARENTAL_CONSENT_TEXT,
  WITHDRAWAL_WAIVER_TEXT,
  checkPurchase,
  formatEuros,
  isMinor,
  octetsToRevoke,
  parseBirthMonth,
  ageFromBirthMonth,
  MIN_PLAYER_AGE,
  spendingReminder,
  startOfParisMonth,
  type OctetsLedgerReason,
  type PurchaseRefusal,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { featureFor } from './feature-access';
import { groupIds } from './linked-accounts';
import type { Mailer } from './mailer';
import type { PaidSession, StripeGateway } from './stripe';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface PaymentsDeps {
  db: Db;
  settings: Settings;
  gateway: StripeGateway | null;
  mailer?: Mailer;
  publicUrl: string;
  now: () => Date;
  /** Consentement aux CGV sur la page Stripe (`STRIPE_TOS_CONSENT=1`, URL déclarée chez Stripe). */
  termsConsent?: boolean;
  /**
   * Mode test seulement : le pays de la CARTE n'est pas contrôlé (les cartes de test de
   * contestation de Stripe sont américaines). L'adresse de facturation reste contrôlée.
   * Jamais avec une clé de production (voir `testCardsAnyCountry` dans app.ts).
   */
  testCardsAnyCountry?: boolean;
}

/** Paiement en cours de moins de 35 minutes (sessions Stripe valables 31 min) : compté dans le plafond. */
const PENDING_WINDOW_MS = 35 * 60_000;
const SESSION_TTL_MS = 31 * 60_000;

const birthOf = (birthMonth: string | null) => {
  if (!birthMonth) return null;
  const [y, m] = birthMonth.split('-').map(Number);
  return { year: y!, month: m! };
};

/**
 * Dépense du mois (heure de Paris) de tout le groupe de comptes liés, en centimes TTC :
 * paiements encaissés moins remboursés, plus ceux en cours (une session ouverte compte déjà,
 * sinon deux onglets passeraient le plafond).
 */
async function groupMonthSpending(db: Db | Tx, ids: number[], now: Date) {
  const since = startOfParisMonth(now);
  const pendingSince = new Date(now.getTime() - PENDING_WINDOW_MS);
  const { rows } = await db.execute<{ spent: number; minor: boolean }>(sql`
    select
      coalesce((select sum(p.cents - p.refunded_cents) from payments p
        where p.user_id = any(${sql.param(ids)}::int[])
          and ((p.status in ('paid', 'partially_refunded', 'disputed') and p.paid_at >= ${since.toISOString()}::timestamptz)
            or (p.status = 'pending' and p.created_at >= ${pendingSince.toISOString()}::timestamptz))), 0)::int as spent,
      false as minor
  `);
  return rows[0]!.spent;
}

async function groupHasMinor(db: Db | Tx, ids: number[], now: Date) {
  const { rows } = await db.execute<{ birth_month: string | null }>(sql`
    select to_char(birth_month, 'YYYY-MM') as birth_month from users where id = any(${sql.param(ids)}::int[])
  `);
  return rows.some((r) => {
    const b = birthOf(r.birth_month);
    return b ? isMinor(b, now) : false;
  });
}

/** État des paiements pour le joueur : solde, plafond du mois, rappel, âge déclaré. */
export async function paymentsView(deps: PaymentsDeps, userId: number) {
  const now = deps.now();
  const [user] = await deps.db
    .select({
      octets: users.octets,
      birthMonth: sql<string | null>`to_char(${users.birthMonth}, 'YYYY-MM')`,
      parentalConsentAt: users.parentalConsentAt,
      blockedAt: users.paymentsBlockedAt,
      blockedReason: users.paymentsBlockedReason,
      countryCode: users.countryCode,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new ApiError(401, 'unauthenticated');
  const eco = await deps.settings.economy(null);
  const ids = await groupIds(deps.db, userId);
  const spentCents = await groupMonthSpending(deps.db, ids, now);
  const birth = birthOf(user.birthMonth);
  const minor = birth ? isMinor(birth, now) || (await groupHasMinor(deps.db, ids, now)) : false;
  const capCents = minor
    ? eco['payments.caps'].minorMonthlyCents
    : eco['payments.caps'].monthlyCents;
  return {
    available: !!deps.gateway,
    octets: user.octets,
    birthMonthSet: !!user.birthMonth,
    minor: birth ? isMinor(birth, now) : null,
    groupMinor: minor,
    parentalConsent: !!user.parentalConsentAt,
    blocked: !!user.blockedAt,
    blockedReason: user.blockedReason,
    country: user.countryCode,
    spentCents,
    capCents,
    remainingCents: Math.max(0, capCents - spentCents),
    reminder: spendingReminder(spentCents, eco['payments.caps']),
    bundles: eco['payments.bundles'],
    vat: eco['payments.vat'],
    texts: { waiver: WITHDRAWAL_WAIVER_TEXT, parentalConsent: PARENTAL_CONSENT_TEXT },
  };
}

/** Mois de naissance, déclaré une seule fois (le staff seul peut le corriger ensuite). */
export async function setBirthMonth(db: Db, userId: number, value: string, now: Date) {
  const birth = parseBirthMonth(value, now);
  if (!birth) throw new ApiError(400, 'invalid_birth_month');
  if (ageFromBirthMonth(birth, now) < MIN_PLAYER_AGE) throw new ApiError(409, 'too_young');
  const { rows } = await db.execute<{ id: number }>(sql`
    update users set birth_month = ${`${value}-01`}::date
    where id = ${userId} and birth_month is null returning id
  `);
  if (!rows.length) throw new ApiError(409, 'birth_month_already_set');
  return { minor: isMinor(birth, now) };
}

/**
 * Lance un paiement : contrôles (pays, blocage, âge, accord parental, renonciation, plafond du
 * groupe), ligne `payments` en attente, puis session Stripe Checkout. Un refus est noté dans
 * `payment_attempts`. Le crédit ne vient JAMAIS d'ici : seulement du webhook signé.
 */
export async function startCheckout(
  deps: PaymentsDeps,
  userId: number,
  input: { bundleCode: string; withdrawalWaiver: boolean; parentalConsent: boolean },
): Promise<
  | { paymentId: number; clientSecret: string; publishableKey: string }
  | { paymentId: number; url: string }
> {
  const now = deps.now();
  const { db } = deps;
  const refuse = async (reason: PurchaseRefusal | 'payments_unavailable'): Promise<never> => {
    await db
      .insert(paymentAttempts)
      .values({ userId, bundleCode: input.bundleCode, reason, createdAt: now });
    throw new ApiError(409, reason);
  };
  if (!deps.gateway) return refuse('payments_unavailable');
  if (!(await featureFor(db, deps.settings, userId, 'FEATURE_PAYMENTS')))
    return refuse('payments_closed');
  const eco = await deps.settings.economy(null);
  const bundle = eco['payments.bundles'].find((b) => b.code === input.bundleCode);

  const created = await db.transaction(async (tx) => {
    // Verrou du compte : deux demandes simultanées ne passent pas le plafond ensemble.
    const [user] = await tx
      .select({
        email: users.email,
        countryCode: users.countryCode,
        birthMonth: sql<string | null>`to_char(${users.birthMonth}, 'YYYY-MM')`,
        parentalConsentAt: users.parentalConsentAt,
        blockedAt: users.paymentsBlockedAt,
        octets: users.octets,
      })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const ids = await groupIds(tx, userId);
    // Tous les comptes du groupe verrouillés, toujours dans le même ordre (pas d'interblocage) :
    // deux comptes liés qui paient en même temps ne passent pas le plafond commun ensemble.
    await tx.execute(
      sql`select id from users where id = any(${sql.param(ids)}::int[]) order by id for update`,
    );
    const birth = birthOf(user.birthMonth);
    const verdict = checkPurchase({
      bundle,
      countryCode: user.countryCode,
      birth,
      parentalConsent: !!user.parentalConsentAt || input.parentalConsent,
      withdrawalWaiver: input.withdrawalWaiver,
      blocked: !!user.blockedAt || user.octets < 0,
      groupSpentCents: await groupMonthSpending(tx, ids, now),
      groupHasMinor: await groupHasMinor(tx, ids, now),
      caps: eco['payments.caps'],
      now,
    });
    if (!verdict.ok) return { refused: verdict.reason };
    if (verdict.minor && !user.parentalConsentAt) {
      await tx.update(users).set({ parentalConsentAt: now }).where(eq(users.id, userId));
    }
    const [row] = await tx
      .insert(payments)
      .values({
        userId,
        bundleCode: bundle!.code,
        cents: bundle!.cents,
        octets: bundle!.octets,
        withdrawalWaiverAt: now,
        parentalConsentAt: verdict.minor ? (user.parentalConsentAt ?? now) : null,
        minor: verdict.minor,
        createdAt: now,
      })
      .returning({ id: payments.id });
    return { paymentId: row!.id, email: user.email };
  });
  if ('refused' in created) return refuse(created.refused!);

  const base = deps.publicUrl.replace(/\/$/, '');
  const vat = eco['payments.vat'];
  try {
    const session = await deps.gateway.createCheckout({
      paymentId: created.paymentId,
      userId,
      email: created.email,
      bundleCode: bundle!.code,
      octets: bundle!.octets,
      cents: bundle!.cents,
      // {CHECKOUT_SESSION_ID} : remplacé par Stripe au retour du formulaire intégré.
      returnUrl: `${base}/achats?paiement=${created.paymentId}&session_id={CHECKOUT_SESSION_ID}`,
      successUrl: `${base}/achats?paiement=${created.paymentId}`,
      cancelUrl: `${base}/octets?annule=1`,
      invoiceFooter:
        vat.mode === 'franchise'
          ? vat.mention
          : `${vat.mention} (TVA ${vat.ratePercent} % incluse)`,
      waiverText: WITHDRAWAL_WAIVER_TEXT,
      termsConsent: !!deps.termsConsent,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });
    await db
      .update(payments)
      .set({ stripeSessionId: session.id })
      .where(eq(payments.id, created.paymentId));
    if (session.clientSecret && deps.gateway.publishableKey)
      return {
        paymentId: created.paymentId,
        clientSecret: session.clientSecret,
        publishableKey: deps.gateway.publishableKey,
      };
    if (!session.url) throw new Error('stripe_session_incomplete');
    return { paymentId: created.paymentId, url: session.url };
  } catch (err) {
    await db.update(payments).set({ status: 'failed' }).where(eq(payments.id, created.paymentId));
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, 'payment_provider_error');
  }
}

async function ledger(
  tx: Tx,
  userId: number,
  delta: number,
  reason: OctetsLedgerReason,
  refId: number,
  externalRef: string,
  now: Date,
) {
  if (!delta) return;
  await tx.insert(currencyLedger).values({
    userId,
    currency: 'octets',
    delta,
    reason,
    refId,
    externalRef,
    createdAt: now,
  });
}

/** Solde négatif ou contestation : achats et dépenses bloqués (alerte du dashboard). */
async function block(tx: Tx, userId: number, reason: string, now: Date) {
  await tx.execute(sql`
    update users set payments_blocked_at = coalesce(payments_blocked_at, ${now.toISOString()}::timestamptz),
      payments_blocked_reason = ${reason}
    where id = ${userId}
  `);
}

const FRANCE = 'FR';
/** Paiements dont les Octets ont été crédités : les seuls qu'un remboursement peut débiter. */
const CREDITED: readonly string[] = ['paid', 'partially_refunded', 'refunded', 'disputed'];

/**
 * Session payée (webhook) : crédit des Octets, une seule fois. Pays de facturation ou de la
 * carte hors de France : aucun crédit, remboursement automatique. Montant différent du lot :
 * aucun crédit (le staff regarde).
 */
async function creditSession(deps: PaymentsDeps, sessionId: string): Promise<string> {
  const session: PaidSession = await deps.gateway!.retrieveSession(sessionId);
  if (session.paymentStatus !== 'paid') return 'unpaid';
  const now = deps.now();
  const outcome = await deps.db.transaction(async (tx) => {
    const byRef = session.clientReferenceId ? Number(session.clientReferenceId) : NaN;
    const [p] = await tx
      .select()
      .from(payments)
      .where(
        Number.isFinite(byRef) ? eq(payments.id, byRef) : eq(payments.stripeSessionId, session.id),
      )
      .for('update');
    if (!p || !p.userId) return { status: 'unknown' as const };
    if (p.stripeSessionId && p.stripeSessionId !== session.id)
      return { status: 'mismatch' as const };
    // Refusé pour le pays mais pas encore remboursé (échec de l'appel) : on relance le
    // remboursement, avec une clé d'idempotence (jamais deux remboursements).
    if (p.status === 'refused_country' && p.refundedCents === 0)
      return { status: 'refused_country' as const, payment: p };
    if (p.status !== 'pending' && p.status !== 'expired') return { status: 'already' as const };
    const details = {
      stripeSessionId: session.id,
      stripePaymentIntentId: session.paymentIntentId,
      stripeChargeId: session.chargeId,
      receiptUrl: session.receiptUrl,
      invoiceId: session.invoiceId,
      invoiceNumber: session.invoiceNumber,
      invoiceUrl: session.invoiceUrl,
      invoicePdf: session.invoicePdf,
      billingCountry: session.billingCountry,
      cardCountry: session.cardCountry,
      paidAt: now,
    };
    const outside =
      (session.billingCountry && session.billingCountry !== FRANCE) ||
      (!deps.testCardsAnyCountry && session.cardCountry && session.cardCountry !== FRANCE);
    if (outside) {
      await tx
        .update(payments)
        .set({ ...details, status: 'refused_country' })
        .where(eq(payments.id, p.id));
      return { status: 'refused_country' as const, payment: p };
    }
    if (session.amountTotal !== p.cents) {
      await tx
        .update(payments)
        .set({ ...details, status: 'failed' })
        .where(eq(payments.id, p.id));
      return { status: 'amount_mismatch' as const };
    }
    await tx
      .update(payments)
      .set({ ...details, status: 'paid' })
      .where(eq(payments.id, p.id));
    await tx
      .update(users)
      .set({ octets: sql`${users.octets} + ${p.octets}` })
      .where(eq(users.id, p.userId));
    await ledger(tx, p.userId, p.octets, 'purchase', p.id, session.id, now);
    const [u] = await tx
      .select({ email: users.email, username: users.username })
      .from(users)
      .where(eq(users.id, p.userId));
    return { status: 'credited' as const, payment: p, user: u! };
  });
  if (outcome.status === 'refused_country' && session.paymentIntentId) {
    // Une erreur ici remonte : l'événement est oublié, Stripe le renverra et on relancera.
    await deps.gateway!.refund(session.paymentIntentId, {
      reason: 'Paiements ouverts en France seulement',
      idempotencyKey: `refund-country-${outcome.payment.id}`,
    });
  }
  if (outcome.status === 'credited' && deps.mailer) {
    const p = outcome.payment;
    await deps.mailer
      .send({
        to: outcome.user.email,
        subject: `Pixpedia : ${p.octets} Octets ajoutés à ton compte`,
        text: [
          `Salut ${outcome.user.username},`,
          '',
          `Ton achat de ${p.octets.toLocaleString('fr-FR')} Octets (${formatEuros(p.cents)} TTC) est validé : ils sont déjà sur ton compte.`,
          '',
          'Tu as demandé la livraison immédiate et renoncé à ton droit de rétractation :',
          `« ${WITHDRAWAL_WAIVER_TEXT} »`,
          '',
          session.receiptUrl ? `Reçu : ${session.receiptUrl}` : '',
          session.invoiceUrl
            ? `Facture${session.invoiceNumber ? ` n° ${session.invoiceNumber}` : ''} : ${session.invoiceUrl}`
            : '',
          `Historique de tes achats : ${deps.publicUrl.replace(/\/$/, '')}/achats`,
          '',
          'Les Octets servent à des objets fixes (jamais de hasard), ne se revendent pas et ne se convertissent pas en euros.',
          '',
          'L’équipe Pixpedia',
        ]
          .filter((l, i, a) => l !== '' || a[i - 1] !== '')
          .join('\n'),
      })
      .catch(() => undefined);
  }
  return outcome.status;
}

/** Remboursement (total ou partiel) : Octets retirés au prorata ; solde négatif ⇒ blocage. */
/** L'événement arrive avant que son paiement soit connu : Stripe le renverra plus tard. */
export class PaymentNotReadyError extends Error {}

/**
 * Paiement d'un PaymentIntent, prêt à être remboursé ou contesté. Les événements de Stripe
 * n'arrivent pas toujours dans l'ordre (une contestation peut précéder `checkout.session
 * .completed`) : si le paiement n'a pas encore son PaymentIntent, on le retrouve par les
 * métadonnées (`paymentId`) et on traite d'abord sa session (crédit idempotent). Introuvable :
 * erreur, pour que Stripe renvoie l'événement au lieu qu'il soit perdu.
 */
async function paymentForIntent(deps: PaymentsDeps, pi: string): Promise<number> {
  const [known] = await deps.db
    .select({ id: payments.id, status: payments.status })
    .from(payments)
    .where(eq(payments.stripePaymentIntentId, pi));
  if (known && known.status !== 'pending') return known.id;
  const id = known?.id ?? (await deps.gateway!.paymentIdForIntent(pi));
  if (!id) throw new PaymentNotReadyError(`paiement introuvable pour ${pi}`);
  const [row] = await deps.db
    .select({ status: payments.status, session: payments.stripeSessionId })
    .from(payments)
    .where(eq(payments.id, id));
  if (!row) throw new PaymentNotReadyError(`paiement ${id} introuvable`);
  if ((row.status === 'pending' || row.status === 'expired') && row.session) {
    await creditSession(deps, row.session);
  }
  return id;
}

async function onRefund(deps: PaymentsDeps, charge: Stripe.Charge): Promise<string> {
  const pi =
    typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!pi) return 'no_payment_intent';
  const paymentId = await paymentForIntent(deps, pi);
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
    if (!p || !p.userId) return 'unknown';
    const refunded = Math.min(p.cents, charge.amount_refunded);
    // Jamais crédité (refus de pays, montant faux, échec) : on note le remboursement sans
    // toucher au solde, sinon des Octets jamais donnés seraient retirés.
    if (!CREDITED.includes(p.status)) {
      await tx.update(payments).set({ refundedCents: refunded }).where(eq(payments.id, p.id));
      return 'refunded_uncredited';
    }
    const target = Math.max(p.revokedOctets, octetsToRevoke(p.octets, p.cents, refunded));
    const delta = target - p.revokedOctets;
    const status =
      p.status === 'disputed'
        ? 'disputed'
        : refunded >= p.cents
          ? 'refunded'
          : 'partially_refunded';
    await tx
      .update(payments)
      .set({ refundedCents: refunded, revokedOctets: target, status })
      .where(eq(payments.id, p.id));
    if (delta > 0) {
      const [u] = await tx
        .update(users)
        .set({ octets: sql`${users.octets} - ${delta}` })
        .where(eq(users.id, p.userId))
        .returning({ octets: users.octets });
      await ledger(tx, p.userId, -delta, 'refund', p.id, charge.id, now);
      if (u!.octets < 0) await block(tx, p.userId, 'negative_balance', now);
    }
    return 'refunded';
  });
}

/** Contestation ouverte : tous les Octets du paiement retirés, compte bloqué. */
async function onDispute(
  deps: PaymentsDeps,
  dispute: Stripe.Dispute,
  closed: boolean,
): Promise<string> {
  const pi =
    typeof dispute.payment_intent === 'string'
      ? dispute.payment_intent
      : dispute.payment_intent?.id;
  if (!pi) return 'no_payment_intent';
  const paymentId = await paymentForIntent(deps, pi);
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
    if (!p || !p.userId) return 'unknown';
    if (!CREDITED.includes(p.status)) return 'dispute_uncredited';
    if (!closed) {
      const delta = p.octets - p.revokedOctets;
      await tx
        .update(payments)
        .set({ status: 'disputed', revokedOctets: p.octets })
        .where(eq(payments.id, p.id));
      if (delta > 0) {
        await tx
          .update(users)
          .set({ octets: sql`${users.octets} - ${delta}` })
          .where(eq(users.id, p.userId));
        await ledger(tx, p.userId, -delta, 'dispute', p.id, dispute.id, now);
      }
      await block(tx, p.userId, 'dispute', now);
      return 'disputed';
    }
    if (dispute.status !== 'won' || p.status !== 'disputed') return 'closed';
    // Gagnée : on rend ce que la contestation avait retiré (pas ce qu'un remboursement a pris).
    const keep = octetsToRevoke(p.octets, p.cents, p.refundedCents);
    const back = p.revokedOctets - keep;
    await tx
      .update(payments)
      .set({
        status: p.refundedCents ? 'partially_refunded' : 'paid',
        revokedOctets: keep,
      })
      .where(eq(payments.id, p.id));
    if (back > 0) {
      const [u] = await tx
        .update(users)
        .set({ octets: sql`${users.octets} + ${back}` })
        .where(eq(users.id, p.userId))
        .returning({ octets: users.octets });
      await ledger(tx, p.userId, back, 'dispute_won', p.id, dispute.id, now);
      const { rows: open } = await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from payments where user_id = ${p.userId} and status = 'disputed'`,
      );
      if (u!.octets >= 0 && !open[0]!.n) {
        await tx.execute(sql`
          update users set payments_blocked_at = null, payments_blocked_reason = null
          where id = ${p.userId} and payments_blocked_reason in ('dispute', 'negative_balance')
        `);
      }
    }
    return 'dispute_won';
  });
}

/**
 * Événement Stripe signé (le corps a déjà été vérifié) : idempotent par son identifiant
 * (`stripe_events`). Renvoie ce qui a été fait, pour le journal.
 */
export async function handleStripeEvent(deps: PaymentsDeps, event: Stripe.Event): Promise<string> {
  const fresh = await deps.db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type, receivedAt: deps.now() })
    .onConflictDoNothing()
    .returning({ id: stripeEvents.id });
  if (!fresh.length) return 'duplicate';
  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        return await creditSession(deps, event.data.object.id);
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const failed = event.type === 'checkout.session.async_payment_failed';
        await deps.db
          .update(payments)
          .set({ status: failed ? 'failed' : 'expired' })
          .where(
            and(eq(payments.stripeSessionId, event.data.object.id), eq(payments.status, 'pending')),
          );
        return failed ? 'failed' : 'expired';
      }
      case 'charge.refunded':
        return await onRefund(deps, event.data.object);
      case 'charge.dispute.created':
        return await onDispute(deps, event.data.object, false);
      case 'charge.dispute.closed':
        return await onDispute(deps, event.data.object, true);
      default:
        return 'ignored';
    }
  } catch (err) {
    // Échec du traitement : l'événement est oublié pour que Stripe puisse le renvoyer.
    await deps.db.delete(stripeEvents).where(eq(stripeEvents.id, event.id));
    throw err;
  }
}

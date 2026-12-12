import Stripe from 'stripe';

/**
 * Passerelle Stripe (chantier B) : ce dont le jeu a besoin, et rien d'autre. Le SDK réel en
 * production ; une fausse passerelle dans les tests (la signature des webhooks, elle, est
 * toujours vérifiée par le vrai SDK). Sans `STRIPE_SECRET_KEY` : paiements coupés.
 */
export interface CheckoutInput {
  paymentId: number;
  userId: number;
  email: string;
  bundleCode: string;
  octets: number;
  cents: number;
  /** Formulaire intégré au site (Embedded Checkout) : retour unique, sans page d'annulation. */
  returnUrl: string;
  /** Page hébergée par Stripe (repli sans clé publique) : succès et annulation. */
  successUrl: string;
  cancelUrl: string;
  /** Mention de TVA du pied de facture (franchise en base, ou taux). */
  invoiceFooter: string;
  /** Texte affiché sous le bouton « Payer » (renonciation au droit de rétractation). */
  waiverText: string;
  /** Consentement aux CGV sur la page Stripe (exige l'URL des CGV dans le Dashboard). */
  termsConsent: boolean;
  /** Fin de validité de la session (au moins 30 minutes chez Stripe). */
  expiresAt: Date;
}

/** Abonnement Pixpedia+ (12/12) : session Stripe en mode `subscription`. */
export interface SubscriptionCheckoutInput {
  paymentId: number;
  userId: number;
  email: string;
  /** Client Stripe déjà connu (ancien abonnement) : réutilisé, sinon créé par Stripe. */
  customerId: string | null;
  name: string;
  cents: number;
  octets: number;
  returnUrl: string;
  successUrl: string;
  cancelUrl: string;
  invoiceFooter: string;
  waiverText: string;
  termsConsent: boolean;
  expiresAt: Date;
}

/** Ce que le webhook lit d'une facture d'abonnement payée. */
export interface PaidInvoice {
  id: string;
  /** 'paid' seul crédite. */
  status: string | null;
  subscriptionId: string | null;
  customerId: string | null;
  /** Métadonnées de l'abonnement (`userId`, `paymentId` du premier mois). */
  metadata: Record<string, string>;
  /** `subscription_create` (premier mois), `subscription_cycle` (renouvellement)… */
  billingReason: string | null;
  amountPaid: number;
  /** Fin de la période facturée (la plus lointaine des lignes). */
  periodEnd: Date | null;
  paymentIntentId: string | null;
  chargeId: string | null;
  receiptUrl: string | null;
  billingCountry: string | null;
  cardCountry: string | null;
  number: string | null;
  hostedUrl: string | null;
  pdf: string | null;
}

/** État d'un abonnement chez Stripe. */
export interface SubscriptionInfo {
  id: string;
  customerId: string | null;
  status: string;
  cancelAtPeriodEnd: boolean;
  metadata: Record<string, string>;
}

/** Ce que le webhook lit d'une session payée (session → PaymentIntent → charge, facture). */
export interface PaidSession {
  id: string;
  /** 'paid' | 'unpaid' | 'no_payment_required' (seul 'paid' crédite). */
  paymentStatus: string;
  clientReferenceId: string | null;
  amountTotal: number | null;
  paymentIntentId: string | null;
  chargeId: string | null;
  receiptUrl: string | null;
  billingCountry: string | null;
  cardCountry: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceUrl: string | null;
  invoicePdf: string | null;
  /** `payment` (lot d'Octets) ou `subscription` (Pixpedia+). */
  mode: string;
  subscriptionId: string | null;
  customerId: string | null;
}

/** Session créée : `clientSecret` en mode intégré, `url` en mode page hébergée. */
export type CheckoutSession =
  | { id: string; clientSecret: string; url?: undefined }
  | { id: string; url: string; clientSecret?: undefined };

export interface StripeGateway {
  /**
   * Clé publique (`STRIPE_PUBLISHABLE_KEY`) : présente = formulaire de paiement intégré au site
   * (`clientSecret`), absente = page hébergée par Stripe (`url`).
   */
  publishableKey: string | null;
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  retrieveSession(id: string): Promise<PaidSession>;
  /** Pixpedia+ : session d'abonnement mensuel (formulaire intégré ou page hébergée). */
  createSubscriptionCheckout(input: SubscriptionCheckoutInput): Promise<CheckoutSession>;
  retrieveInvoice(id: string): Promise<PaidInvoice>;
  retrieveSubscription(id: string): Promise<SubscriptionInfo>;
  /** Résiliation en fin de période (`true`) ou reprise (`false`). */
  setCancelAtPeriodEnd(id: string, cancel: boolean): Promise<SubscriptionInfo>;
  /** Arrêt immédiat (contestation, pays hors de France). */
  cancelNow(id: string): Promise<void>;
  /** Portail client Stripe : carte bancaire et factures. */
  portalUrl(customerId: string, returnUrl: string): Promise<string>;
  /**
   * Remboursement (total si `cents` absent) d'un PaymentIntent. `idempotencyKey` : rejouer la
   * même demande ne rembourse jamais deux fois (clé Stripe).
   */
  refund(
    paymentIntentId: string,
    opts: { cents?: number; reason: string; idempotencyKey?: string },
  ): Promise<{ id: string }>;
  /** Identifiant du paiement du jeu, lu dans les métadonnées d'un PaymentIntent. */
  paymentIdForIntent(paymentIntentId: string): Promise<number | null>;
  /** Vérifie la signature et renvoie l'événement (lève une erreur sinon). */
  constructEvent(rawBody: Buffer | string, signature: string): Stripe.Event;
}

/** Libellé de suivi des sessions dans le Dashboard Stripe (suffixe de 8 lettres). */
const INTEGRATION_ID = 'pixpedia-octets-kqzrvmwt';

export function createStripeGateway(
  env: Record<string, string | undefined> = process.env,
): StripeGateway | null {
  const key = env.STRIPE_SECRET_KEY;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  if (!key || !webhookSecret) return null;
  // Version de l'API : celle du SDK installé (épinglée par stripe@23).
  const stripe = new Stripe(key, { appInfo: { name: 'Pixpedia' } });
  const publishableKey = env.STRIPE_PUBLISHABLE_KEY?.startsWith('pk_')
    ? env.STRIPE_PUBLISHABLE_KEY
    : null;
  return {
    publishableKey,
    async createCheckout(i) {
      const embedded = !!publishableKey;
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        // Carte seulement (Apple Pay et Google Pay compris) : son pays doit être la France (webhook).
        allowed_payment_method_types: ['card'],
        ...(embedded
          ? { ui_mode: 'embedded_page' as const, return_url: i.returnUrl }
          : { success_url: i.successUrl, cancel_url: i.cancelUrl }),
        expires_at: Math.floor(i.expiresAt.getTime() / 1000),
        client_reference_id: String(i.paymentId),
        customer_email: i.email,
        customer_creation: 'always',
        billing_address_collection: 'required',
        locale: 'fr',
        integration_identifier: INTEGRATION_ID,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: i.cents,
              // Prix TTC : en franchise en base, aucune TVA n'est ajoutée.
              tax_behavior: 'inclusive',
              product_data: {
                name: `${i.octets.toLocaleString('fr-FR')} Octets`,
                description:
                  'Monnaie du jeu Pixpedia, pour des objets fixes. Aucun hasard, non revendable, non remboursable en euros.',
              },
            },
          },
        ],
        invoice_creation: {
          enabled: true,
          invoice_data: {
            description: `${i.octets} Octets (lot ${i.bundleCode})`,
            footer: i.invoiceFooter,
            metadata: { paymentId: String(i.paymentId), userId: String(i.userId) },
          },
        },
        custom_text: { submit: { message: i.waiverText } },
        ...(i.termsConsent
          ? { consent_collection: { terms_of_service: 'required' as const } }
          : {}),
        payment_intent_data: {
          metadata: { paymentId: String(i.paymentId), userId: String(i.userId) },
        },
        metadata: {
          paymentId: String(i.paymentId),
          userId: String(i.userId),
          bundle: i.bundleCode,
        },
      });
      if (embedded) {
        if (!session.client_secret) throw new Error('stripe_session_without_client_secret');
        return { id: session.id, clientSecret: session.client_secret };
      }
      if (!session.url) throw new Error('stripe_session_without_url');
      return { id: session.id, url: session.url };
    },
    async retrieveSession(id) {
      const s = await stripe.checkout.sessions.retrieve(id, {
        expand: ['payment_intent.latest_charge', 'invoice'],
      });
      const pi = typeof s.payment_intent === 'object' ? s.payment_intent : null;
      const charge = pi && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const invoice = typeof s.invoice === 'object' ? s.invoice : null;
      return {
        id: s.id,
        paymentStatus: s.payment_status,
        clientReferenceId: s.client_reference_id,
        amountTotal: s.amount_total,
        paymentIntentId: pi?.id ?? (typeof s.payment_intent === 'string' ? s.payment_intent : null),
        chargeId: charge?.id ?? null,
        receiptUrl: charge?.receipt_url ?? null,
        billingCountry: s.customer_details?.address?.country ?? null,
        cardCountry: charge?.payment_method_details?.card?.country ?? null,
        invoiceId: invoice?.id ?? (typeof s.invoice === 'string' ? s.invoice : null),
        invoiceNumber: invoice?.number ?? null,
        invoiceUrl: invoice?.hosted_invoice_url ?? null,
        invoicePdf: invoice?.invoice_pdf ?? null,
        mode: s.mode,
        subscriptionId:
          typeof s.subscription === 'string' ? s.subscription : (s.subscription?.id ?? null),
        customerId: typeof s.customer === 'string' ? s.customer : (s.customer?.id ?? null),
      };
    },
    async createSubscriptionCheckout(i) {
      const embedded = !!publishableKey;
      const meta = { paymentId: String(i.paymentId), userId: String(i.userId) };
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        allowed_payment_method_types: ['card'],
        ...(embedded
          ? { ui_mode: 'embedded_page' as const, return_url: i.returnUrl }
          : { success_url: i.successUrl, cancel_url: i.cancelUrl }),
        expires_at: Math.floor(i.expiresAt.getTime() / 1000),
        client_reference_id: String(i.paymentId),
        ...(i.customerId ? { customer: i.customerId } : { customer_email: i.email }),
        billing_address_collection: 'required',
        locale: 'fr',
        integration_identifier: INTEGRATION_ID,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: i.cents,
              tax_behavior: 'inclusive',
              recurring: { interval: 'month' },
              product_data: {
                name: `${i.name} (abonnement mensuel)`,
                description: `Sans pub, badge, vitrine agrandie et ${i.octets.toLocaleString('fr-FR')} Octets chaque mois. Résiliable à tout moment.`,
              },
            },
          },
        ],
        custom_text: { submit: { message: i.waiverText } },
        ...(i.termsConsent
          ? { consent_collection: { terms_of_service: 'required' as const } }
          : {}),
        // Mention de TVA des factures d'abonnement : pied de page par défaut des factures du
        // compte Stripe (Paramètres → Facturation → Modèle de facture), `invoiceFooter` ici.
        subscription_data: { metadata: meta, description: i.invoiceFooter },
        metadata: { ...meta, kind: 'subscription' },
      });
      if (embedded) {
        if (!session.client_secret) throw new Error('stripe_session_without_client_secret');
        return { id: session.id, clientSecret: session.client_secret };
      }
      if (!session.url) throw new Error('stripe_session_without_url');
      return { id: session.id, url: session.url };
    },
    async retrieveInvoice(id) {
      const inv = await stripe.invoices.retrieve(id, { expand: ['payments'] });
      const sub = inv.parent?.subscription_details;
      const paid = inv.payments?.data.find((p) => p.status === 'paid') ?? inv.payments?.data[0];
      const piRef = paid?.payment.payment_intent;
      const piId = typeof piRef === 'string' ? piRef : (piRef?.id ?? null);
      const pi = piId
        ? await stripe.paymentIntents.retrieve(piId, { expand: ['latest_charge'] })
        : null;
      const charge = pi && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const ends = inv.lines.data.map((l) => l.period?.end ?? 0).filter((n) => n > 0);
      return {
        id: inv.id!,
        status: inv.status,
        subscriptionId: sub
          ? typeof sub.subscription === 'string'
            ? sub.subscription
            : sub.subscription.id
          : null,
        customerId: typeof inv.customer === 'string' ? inv.customer : (inv.customer?.id ?? null),
        metadata: (sub?.metadata ?? {}) as Record<string, string>,
        billingReason: inv.billing_reason,
        amountPaid: inv.amount_paid,
        periodEnd: ends.length ? new Date(Math.max(...ends) * 1000) : null,
        paymentIntentId: piId,
        chargeId: charge?.id ?? null,
        receiptUrl: charge?.receipt_url ?? null,
        billingCountry:
          inv.customer_address?.country ?? charge?.billing_details?.address?.country ?? null,
        cardCountry: charge?.payment_method_details?.card?.country ?? null,
        number: inv.number,
        hostedUrl: inv.hosted_invoice_url ?? null,
        pdf: inv.invoice_pdf ?? null,
      };
    },
    async retrieveSubscription(id) {
      return subscriptionInfo(await stripe.subscriptions.retrieve(id));
    },
    async setCancelAtPeriodEnd(id, cancel) {
      return subscriptionInfo(
        await stripe.subscriptions.update(id, { cancel_at_period_end: cancel }),
      );
    },
    async cancelNow(id) {
      await stripe.subscriptions.cancel(id);
    },
    async portalUrl(customerId, returnUrl) {
      const p = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
        locale: 'fr',
      });
      return p.url;
    },
    async refund(paymentIntentId, opts) {
      const r = await stripe.refunds.create(
        {
          payment_intent: paymentIntentId,
          ...(opts.cents ? { amount: opts.cents } : {}),
          reason: 'requested_by_customer',
          metadata: { reason: opts.reason.slice(0, 450) },
        },
        opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined,
      );
      return { id: r.id };
    },
    async paymentIdForIntent(paymentIntentId) {
      const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
      const id = Number(pi.metadata?.paymentId);
      return Number.isInteger(id) && id > 0 ? id : null;
    },
    constructEvent(rawBody, signature) {
      return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    },
  };
}

function subscriptionInfo(s: Stripe.Subscription): SubscriptionInfo {
  return {
    id: s.id,
    customerId: typeof s.customer === 'string' ? s.customer : s.customer.id,
    status: s.status,
    cancelAtPeriodEnd: s.cancel_at_period_end,
    metadata: (s.metadata ?? {}) as Record<string, string>,
  };
}

/** Vérification de signature seule (tests : vrais événements signés, sans appel réseau). */
export function verifyStripeEvent(
  rawBody: Buffer | string,
  signature: string,
  secret: string,
): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, secret);
}

/**
 * Exception de pays de carte (mode test seulement) : `STRIPE_TEST_CARD_ANY_COUNTRY=1` ET une
 * clé de test. Avec une clé de production, toujours faux.
 */
export function testCardsAnyCountry(env: Record<string, string | undefined>): boolean {
  return (
    env.STRIPE_TEST_CARD_ANY_COUNTRY === '1' && /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? '')
  );
}

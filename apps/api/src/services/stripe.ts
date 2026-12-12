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
      };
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

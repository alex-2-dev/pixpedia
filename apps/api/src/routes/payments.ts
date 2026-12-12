import { desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { payments } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  handleStripeEvent,
  paymentsView,
  setBirthMonth,
  startCheckout,
  type PaymentsDeps,
} from '../services/payments';
import { buyOffer, listOffers } from '../services/octets-shop';
import {
  setSubscriptionCancel,
  subscriptionPortal,
  subscriptionView,
} from '../services/subscription';
import { SUBSCRIPTION_BUNDLE_CODE } from '@pixpedia/shared';
import { requireFlag } from './settings';

const checkoutBody = z
  .object({
    bundle: z.string().min(2).max(30),
    withdrawalWaiver: z.boolean(),
    parentalConsent: z.boolean().default(false),
  })
  .strict();
const subscribeBody = z
  .object({ withdrawalWaiver: z.boolean(), parentalConsent: z.boolean().default(false) })
  .strict();
const birthBody = z.object({ birthMonth: z.string().regex(/^\d{4}-\d{2}$/) }).strict();

const fail = (reply: FastifyReply, err: unknown) => {
  if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
  throw err;
};

/**
 * Octets (chantier B) : achat par Stripe Checkout, mode test tant que le lot `FEATURE_PAYMENTS`
 * est fermé (les admins passent). Le webhook est le SEUL chemin qui crédite des Octets.
 */
export const paymentRoutes: FastifyPluginAsync<PaymentsDeps> = async (app, deps) => {
  const guard = [requireUser, requireFlag(deps.settings, 'FEATURE_PAYMENTS')];

  app.get('/payments/me', { preHandler: guard }, async (req, reply) => {
    try {
      return await paymentsView(deps, req.user!.id);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post(
    '/payments/birth-month',
    { preHandler: guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = birthBody.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await setBirthMonth(deps.db, req.user!.id, body.data.birthMonth, deps.now());
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  app.post(
    '/payments/checkout',
    { preHandler: guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = checkoutBody.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await startCheckout(deps, req.user!.id, {
          bundleCode: body.data.bundle,
          withdrawalWaiver: body.data.withdrawalWaiver,
          parentalConsent: body.data.parentalConsent,
        });
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /**
   * Abonnement Pixpedia+ (12/12, `FEATURE_SUBSCRIPTION`) : état, souscription (même formulaire
   * Stripe intégré), résiliation en fin de période et reprise (résiliation en trois clics),
   * portail Stripe pour la carte et les factures.
   */
  const subGuard = [requireUser, requireFlag(deps.settings, 'FEATURE_SUBSCRIPTION')];
  app.get('/subscription', { preHandler: subGuard }, async (req, reply) => {
    try {
      return {
        ...(await subscriptionView(deps, req.user!.id)),
        payments: await paymentsView(deps, req.user!.id),
      };
    } catch (err) {
      return fail(reply, err);
    }
  });
  app.post(
    '/subscription/checkout',
    { preHandler: subGuard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = subscribeBody.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await startCheckout(deps, req.user!.id, {
          bundleCode: SUBSCRIPTION_BUNDLE_CODE,
          withdrawalWaiver: body.data.withdrawalWaiver,
          parentalConsent: body.data.parentalConsent,
        });
      } catch (err) {
        return fail(reply, err);
      }
    },
  );
  for (const [path, cancel] of [
    ['/subscription/cancel', true],
    ['/subscription/resume', false],
  ] as const) {
    app.post(
      path,
      { preHandler: subGuard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
      async (req, reply) => {
        try {
          return await setSubscriptionCancel(deps, req.user!.id, cancel);
        } catch (err) {
          return fail(reply, err);
        }
      },
    );
  }
  app.post(
    '/subscription/portal',
    { preHandler: subGuard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      try {
        return await subscriptionPortal(deps, req.user!.id);
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /** Boutique d'Octets : objets fixes (tenues de Pix hors saison, titres), jamais de pack. */
  app.get('/octets/offers', { preHandler: guard }, async (req) =>
    listOffers(deps.db, req.user!.id, deps.now()),
  );
  app.post(
    '/octets/offers/:code',
    { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = z
        .object({ code: z.string().regex(/^[a-z0-9-]{2,40}$/) })
        .safeParse(req.params);
      if (!params.success) return sendInvalid(reply, params.error);
      try {
        return await buyOffer(deps.db, deps.settings, req.user!.id, params.data.code, deps.now());
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /** Mes achats : historique, reçus et factures (jamais d'identifiant de carte). */
  app.get('/payments/history', { preHandler: guard }, async (req) => {
    const rows = await deps.db
      .select({
        id: payments.id,
        bundle: payments.bundleCode,
        cents: payments.cents,
        octets: payments.octets,
        status: payments.status,
        refundedCents: payments.refundedCents,
        receiptUrl: payments.receiptUrl,
        invoiceNumber: payments.invoiceNumber,
        invoiceUrl: payments.invoiceUrl,
        invoicePdf: payments.invoicePdf,
        createdAt: payments.createdAt,
        paidAt: payments.paidAt,
      })
      .from(payments)
      .where(eq(payments.userId, req.user!.id))
      .orderBy(desc(payments.createdAt))
      .limit(100);
    return { payments: rows.filter((r) => r.status !== 'pending' || r.paidAt) };
  });

  // Webhook Stripe : corps brut (signature), dans un contexte à part pour ne pas changer le
  // parseur JSON des autres routes.
  await app.register(async (hook) => {
    hook.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
      done(null, body),
    );
    hook.post(
      '/stripe/webhook',
      { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
      async (req, reply) => {
        if (!deps.gateway) return reply.code(503).send({ error: 'payments_unavailable' });
        const signature = req.headers['stripe-signature'];
        if (typeof signature !== 'string')
          return reply.code(400).send({ error: 'missing_signature' });
        let event;
        try {
          event = deps.gateway.constructEvent(req.body as Buffer, signature);
        } catch {
          return reply.code(400).send({ error: 'invalid_signature' });
        }
        const result = await handleStripeEvent(deps, event);
        req.log.info({ stripeEvent: event.id, type: event.type, result }, 'webhook Stripe');
        return { received: true, result };
      },
    );
  });
};

import { and, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { payments, pixItems, shopOffers, type Db } from '@pixpedia/db';
import {
  SHOP_OFFER_KINDS,
  shopCatalogFor,
  shopOfferError,
  startOfParisMonth,
  type ShopOfferKind,
} from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';
import type { StripeGateway } from '../services/stripe';

const reason = z.string().trim().min(5).max(300);

/**
 * Dashboard → Paiements (chantier B, section `payments`, admins seulement) : chiffre
 * d'affaires, achats, remboursements, contestations, plafonds atteints, comptes bloqués,
 * recherche, remboursement manuel (Stripe, puis le webhook débite) et offres en Octets.
 * Les écritures sont notées dans `moderation_log` par le hook du dashboard.
 */
export const adminPaymentsRoutes: FastifyPluginAsync<{
  db: Db;
  gateway: StripeGateway | null;
  now: () => Date;
}> = async (app, { db, gateway, now }) => {
  const guard = { preHandler: requireAdmin };

  app.get('/admin/payments/overview', guard, async () => {
    const month = startOfParisMonth(now()).toISOString();
    const { rows } = await db.execute<{
      revenue_month: number;
      revenue_total: number;
      refunded_total: number;
      purchases_month: number;
      refunds: number;
      disputes_open: number;
      disputes_total: number;
      caps_month: number;
      refused_country: number;
    }>(sql`
      select
        coalesce(sum(cents - refunded_cents) filter (where status in ('paid', 'partially_refunded', 'disputed', 'refunded') and paid_at >= ${month}::timestamptz), 0)::int as revenue_month,
        coalesce(sum(cents - refunded_cents) filter (where status in ('paid', 'partially_refunded', 'disputed', 'refunded')), 0)::int as revenue_total,
        coalesce(sum(refunded_cents), 0)::int as refunded_total,
        count(*) filter (where paid_at >= ${month}::timestamptz and status <> 'refused_country')::int as purchases_month,
        count(*) filter (where status in ('refunded', 'partially_refunded'))::int as refunds,
        count(*) filter (where status = 'disputed')::int as disputes_open,
        count(*) filter (where revoked_octets > 0 and status = 'disputed')::int as disputes_total,
        (select count(*) from payment_attempts where reason in ('cap_minor', 'cap_monthly') and created_at >= ${month}::timestamptz)::int as caps_month,
        count(*) filter (where status = 'refused_country')::int as refused_country
      from payments
    `);
    const { rows: blocked } = await db.execute<{
      id: number;
      username: string;
      octets: number;
      reason: string | null;
      since: Date;
    }>(sql`
      select id, username, octets, payments_blocked_reason as reason, payments_blocked_at as since
      from users where payments_blocked_at is not null order by payments_blocked_at desc limit 100
    `);
    return { ...rows[0]!, blocked, available: !!gateway };
  });

  app.get('/admin/payments', guard, async (req, reply) => {
    const q = z
      .object({
        q: z.string().trim().max(40).default(''),
        status: z.string().max(30).default(''),
      })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { rows } = await db.execute(sql`
      select p.id, p.user_id as "userId", u.username, p.bundle_code as bundle, p.cents, p.octets, p.status,
        p.refunded_cents as "refundedCents", p.revoked_octets as "revokedOctets", p.minor,
        p.billing_country as "billingCountry", p.card_country as "cardCountry",
        p.invoice_number as "invoiceNumber", p.stripe_payment_intent_id as "paymentIntent",
        p.created_at as "createdAt", p.paid_at as "paidAt"
      from payments p left join users u on u.id = p.user_id
      where (${q.data.q} = '' or u.username ilike ${`%${q.data.q}%`} or p.stripe_payment_intent_id = ${q.data.q}
             or p.invoice_number = ${q.data.q})
        and (${q.data.status} = '' or p.status = ${q.data.status})
      order by p.created_at desc limit 200
    `);
    return { payments: rows };
  });

  /** Remboursement manuel (total ou partiel) : Stripe rembourse, le webhook retire les Octets. */
  app.post('/admin/payments/:id/refund', guard, async (req, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z
      .object({ reason, cents: z.number().int().positive().optional() })
      .strict()
      .safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    if (!gateway) return reply.code(503).send({ error: 'payments_unavailable' });
    const [p] = await db.select().from(payments).where(eq(payments.id, params.data.id));
    if (!p) return reply.code(404).send({ error: 'payment_not_found' });
    if (!p.stripePaymentIntentId || !['paid', 'partially_refunded'].includes(p.status))
      return reply.code(409).send({ error: 'payment_not_refundable' });
    const remaining = p.cents - p.refundedCents;
    const cents = Math.min(body.data.cents ?? remaining, remaining);
    if (cents <= 0) return reply.code(409).send({ error: 'payment_not_refundable' });
    const refund = await gateway.refund(p.stripePaymentIntentId, {
      cents: cents === p.cents ? undefined : cents,
      reason: body.data.reason,
      // Une même demande (même paiement, même déjà-remboursé, même montant) ne part qu'une fois.
      idempotencyKey: `admin-refund-${p.id}-${p.refundedCents}-${cents}`,
    });
    return { refundId: refund.id, cents };
  });

  /** Déblocage après régularisation (solde remis à zéro ou plus par un achat, accord du staff). */
  app.post('/admin/payments/users/:id/unblock', guard, async (req, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z.object({ reason }).strict().safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    const { rows } = await db.execute<{ octets: number }>(sql`
      update users set payments_blocked_at = null, payments_blocked_reason = null
      where id = ${params.data.id} and payments_blocked_at is not null and octets >= 0
      returning octets
    `);
    if (!rows.length) return reply.code(409).send({ error: 'cannot_unblock' });
    return { unblocked: true };
  });

  /** Offres, et le catalogue des visuels et tenues de Pix « boutique » pour le formulaire. */
  app.get('/admin/payments/offers', guard, async () => ({
    offers: await db.select().from(shopOffers).orderBy(shopOffers.kind, shopOffers.priceOctets),
    catalog: {
      avatar: shopCatalogFor('avatar'),
      frame: shopCatalogFor('frame'),
      background: shopCatalogFor('background'),
      card_back: shopCatalogFor('card_back'),
      pix: await db
        .select({ code: pixItems.code, name: pixItems.name, slot: pixItems.slot })
        .from(pixItems)
        .where(and(eq(pixItems.source, 'shop'), eq(pixItems.active, true)))
        .orderBy(pixItems.name),
    },
  }));

  const dates = {
    availableFrom: z.coerce.date().nullable().optional(),
    availableUntil: z.coerce.date().nullable().optional(),
  };

  /** Vérifie la référence (catalogue, ou tenue de Pix « boutique » en base) et les dates. */
  const offerError = async (o: {
    kind: ShopOfferKind;
    ref: string;
    availableFrom?: Date | null;
    availableUntil?: Date | null;
  }) => {
    const err = shopOfferError(o);
    if (err) return err;
    if (o.kind === 'pix') {
      const [item] = await db
        .select({ id: pixItems.id })
        .from(pixItems)
        .where(and(eq(pixItems.code, o.ref), eq(pixItems.source, 'shop')));
      // Jamais une tenue du passe ou de saison (CLAUDE.md, « Mon Pix »).
      if (!item) return 'offer_ref_unknown';
    }
    return null;
  };

  /** Création d'une offre (12/12) : objet fixe, jamais un pack ni rien d'aléatoire. */
  app.post('/admin/payments/offers', guard, async (req, reply) => {
    const body = z
      .object({
        code: z.string().regex(/^[a-z0-9-]{2,40}$/),
        kind: z.enum(SHOP_OFFER_KINDS),
        ref: z.string().trim().min(2).max(60),
        name: z.string().trim().min(2).max(80),
        priceOctets: z.number().int().min(1).max(100_000),
        active: z.boolean(),
        ...dates,
      })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const err = await offerError(body.data);
    if (err) return reply.code(409).send({ error: err });
    const [row] = await db
      .insert(shopOffers)
      .values({
        ...body.data,
        availableFrom: body.data.availableFrom ?? null,
        availableUntil: body.data.availableUntil ?? null,
      })
      .onConflictDoNothing({ target: shopOffers.code })
      .returning();
    if (!row) return reply.code(409).send({ error: 'offer_exists' });
    return { offer: row };
  });

  app.put('/admin/payments/offers/:code', guard, async (req, reply) => {
    const params = z.object({ code: z.string().regex(/^[a-z0-9-]{2,40}$/) }).safeParse(req.params);
    const body = z
      .object({
        name: z.string().trim().min(2).max(80),
        priceOctets: z.number().int().min(1).max(100_000),
        active: z.boolean(),
        ...dates,
      })
      .strict()
      .safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    const [current] = await db
      .select()
      .from(shopOffers)
      .where(eq(shopOffers.code, params.data.code));
    if (!current) return reply.code(404).send({ error: 'offer_not_found' });
    const from =
      body.data.availableFrom === undefined ? current.availableFrom : body.data.availableFrom;
    const until =
      body.data.availableUntil === undefined ? current.availableUntil : body.data.availableUntil;
    if (from && until && until <= from) return reply.code(409).send({ error: 'offer_dates' });
    const [row] = await db
      .update(shopOffers)
      .set({ ...body.data, availableFrom: from, availableUntil: until })
      .where(eq(shopOffers.code, params.data.code))
      .returning();
    return { offer: row };
  });
};

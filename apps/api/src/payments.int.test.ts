import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { fromParis } from '@pixpedia/shared';
import { buildApp } from './app';
import { seedShopOffers } from './services/octets-shop';
import { seedPixItems } from './services/pix';
import { staffCookie } from './test-staff';
import {
  verifyStripeEvent,
  type CheckoutInput,
  type PaidSession,
  type StripeGateway,
} from './services/stripe';

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'whsec_test_pixpedia';

/**
 * Octets (chantier B) : paiement Stripe Checkout et webhook, avec des événements SIGNÉS par le
 * vrai SDK (signature vérifiée pour de bon). Seules la lecture de session et le remboursement
 * passent par une passerelle simulée (aucun appel réseau).
 */
describe.skipIf(!url)('Octets : paiements Stripe (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = fromParis(2026, 11, 18, 20);
  const sent: { to: string; subject: string; text: string }[] = [];
  const sessions = new Map<string, PaidSession>();
  const refunds: { pi: string; cents?: number; reason: string; idempotencyKey?: string }[] = [];
  let failNextRefund = false;
  let sessionSeq = 0;
  let eventSeq = 0;

  let lastCheckout: CheckoutInput | null = null;
  const gateway: StripeGateway = {
    // Nul = page hébergée (repli) ; une clé `pk_` = formulaire intégré au site.
    publishableKey: null,
    async createCheckout(i) {
      lastCheckout = i;
      const id = `cs_test_${++sessionSeq}`;
      sessions.set(id, {
        id,
        paymentStatus: 'paid',
        clientReferenceId: String(i.paymentId),
        amountTotal: i.cents,
        paymentIntentId: `pi_test_${sessionSeq}`,
        chargeId: `ch_test_${sessionSeq}`,
        receiptUrl: `https://pay.stripe.com/receipts/${sessionSeq}`,
        billingCountry: 'FR',
        cardCountry: 'FR',
        invoiceId: `in_test_${sessionSeq}`,
        invoiceNumber: `PIX-${String(sessionSeq).padStart(4, '0')}`,
        invoiceUrl: `https://invoice.stripe.com/i/${sessionSeq}`,
        invoicePdf: `https://invoice.stripe.com/i/${sessionSeq}/pdf`,
        mode: 'payment',
        subscriptionId: null,
        customerId: null,
      });
      return gateway.publishableKey
        ? { id, clientSecret: `${id}_secret_test` }
        : { id, url: `https://checkout.stripe.com/c/pay/${id}` };
    },
    async retrieveSession(id) {
      const s = sessions.get(id);
      if (!s) throw new Error('session inconnue');
      return s;
    },
    // Abonnement Pixpedia+ : couvert par subscription.int.test.ts.
    createSubscriptionCheckout: async () => {
      throw new Error('non utilisé ici');
    },
    retrieveInvoice: async () => {
      throw new Error('non utilisé ici');
    },
    retrieveSubscription: async () => {
      throw new Error('non utilisé ici');
    },
    setCancelAtPeriodEnd: async () => {
      throw new Error('non utilisé ici');
    },
    cancelNow: async () => undefined,
    portalUrl: async () => 'https://billing.stripe.com/test',
    async refund(pi, opts) {
      if (failNextRefund) {
        failNextRefund = false;
        throw new Error('Stripe injoignable');
      }
      refunds.push({ pi, ...opts });
      return { id: `re_${refunds.length}` };
    },
    async paymentIdForIntent(pi) {
      const s = [...sessions.values()].find((x) => x.paymentIntentId === pi);
      return s?.clientReferenceId ? Number(s.clientReferenceId) : null;
    },
    constructEvent: (raw, sig) => verifyStripeEvent(raw, sig, SECRET),
  };

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
    await seedPixItems(db);
    await seedShopOffers(db);
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
      stripe: gateway,
      // Indépendant du .env de dev : le pays de la carte est toujours contrôlé ici.
      stripeTestCardsAnyCountry: false,
      publicUrl: 'https://jeu.test',
      mailer: { configured: true, send: async (m) => (sent.push(m), true) },
    });
  });

  afterAll(async () => {
    // Journal du dashboard écrit par ces tests : rien ne doit fuiter vers les autres fichiers.
    await db?.execute(sql`truncate moderation_log, stripe_events`);
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate users, feature_flags, economy_config, stripe_events, discord_accounts restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_PAYMENTS', true)`,
    );
    now = fromParis(2026, 11, 18, 20);
    sent.length = 0;
    refunds.length = 0;
  });

  async function player(name: string, country = 'FR') {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: name,
        email: `${name.toLowerCase()}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: country,
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { cookie: `${c.name}=${c.value}`, id: res.json().user.id as number };
  }
  const call = (cookie: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) =>
    app.inject({ method, url: path, headers: { cookie }, ...(payload ? { payload } : {}) });
  const adult = async (name: string, birthMonth = '1990-05') => {
    const p = await player(name);
    expect((await call(p.cookie, 'POST', '/payments/birth-month', { birthMonth })).statusCode).toBe(
      200,
    );
    return p;
  };
  const checkout = (cookie: string, bundle = 'octets-520', extra: object = {}) =>
    call(cookie, 'POST', '/payments/checkout', { bundle, withdrawalWaiver: true, ...extra });
  const octetsOf = async (id: number) =>
    (await db.execute<{ octets: number }>(sql`select octets from users where id = ${id}`)).rows[0]!
      .octets;

  /** Envoie un événement signé au webhook (comme Stripe). */
  async function webhook(
    type: string,
    object: Record<string, unknown>,
    id = `evt_test_${++eventSeq}`,
  ) {
    const payload = JSON.stringify({
      id,
      object: 'event',
      type,
      api_version: '2026-10-28.endive',
      created: Math.floor(now.getTime() / 1000),
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      data: { object },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    return app.inject({
      method: 'POST',
      url: '/stripe/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      payload,
    });
  }
  const completed = (sessionId: string, id?: string) =>
    webhook('checkout.session.completed', { id: sessionId, object: 'checkout.session' }, id);

  it('achat : session créée, Octets crédités par le webhook signé, email, reçu et facture', async () => {
    const p = await adult('Alice');
    const res = await checkout(p.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    // Rien n'est crédité avant le webhook (le retour sur le site ne compte pas).
    expect(await octetsOf(p.id)).toBe(0);
    const pay = await db.execute<{
      status: string;
      stripe_session_id: string;
      withdrawal_waiver_at: Date;
    }>(sql`select status, stripe_session_id, withdrawal_waiver_at from payments`);
    expect(pay.rows[0]).toMatchObject({ status: 'pending', stripe_session_id: 'cs_test_1' });
    expect(pay.rows[0]!.withdrawal_waiver_at).toBeTruthy();

    const hook = await completed('cs_test_1');
    expect(hook.statusCode).toBe(200);
    expect(hook.json().result).toBe('credited');
    expect(await octetsOf(p.id)).toBe(520);
    const ledger = await db.execute(
      sql`select currency, delta, reason, external_ref from currency_ledger where user_id = ${p.id}`,
    );
    expect(ledger.rows).toEqual([
      { currency: 'octets', delta: 520, reason: 'purchase', external_ref: 'cs_test_1' },
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('renonce expressément à mon droit de rétractation');
    expect(sent[0]!.text).toContain('Facture n° PIX-0001');
    const history = (await call(p.cookie, 'GET', '/payments/history')).json();
    expect(history.payments[0]).toMatchObject({
      status: 'paid',
      octets: 520,
      cents: 499,
      invoiceNumber: 'PIX-0001',
      receiptUrl: 'https://pay.stripe.com/receipts/1',
    });
  });

  it('webhook rejoué : un même événement ne crédite qu’une fois, ni deux événements de la même session', async () => {
    const p = await adult('Bruno');
    await checkout(p.cookie);
    expect((await completed('cs_test_' + sessionSeq, 'evt_fixe')).json().result).toBe('credited');
    expect((await completed('cs_test_' + sessionSeq, 'evt_fixe')).json().result).toBe('duplicate');
    const other = await webhook('checkout.session.async_payment_succeeded', {
      id: 'cs_test_' + sessionSeq,
      object: 'checkout.session',
    });
    expect(other.json().result).toBe('already');
    expect(await octetsOf(p.id)).toBe(520);
  });

  it('signature fausse ou absente : refusé, rien crédité', async () => {
    const p = await adult('Chloe');
    await checkout(p.cookie);
    const payload = JSON.stringify({
      id: 'evt_x',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_test_' + sessionSeq } },
    });
    const bad = await app.inject({
      method: 'POST',
      url: '/stripe/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': Stripe.webhooks.generateTestHeaderString({
          payload,
          secret: 'whsec_autre',
        }),
      },
      payload,
    });
    expect(bad.statusCode).toBe(400);
    const none = await app.inject({
      method: 'POST',
      url: '/stripe/webhook',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(none.statusCode).toBe(400);
    expect(await octetsOf(p.id)).toBe(0);
  });

  it('contrôles avant paiement : lot fermé, pays, mois de naissance, renonciation, refus notés', async () => {
    const p = await player('Denis');
    expect((await checkout(p.cookie)).json().error).toBe('birth_month_required');
    expect(
      (await call(p.cookie, 'POST', '/payments/birth-month', { birthMonth: '2013-02' })).json()
        .error,
    ).toBe('too_young');
    await call(p.cookie, 'POST', '/payments/birth-month', { birthMonth: '1988-03' });
    // Déclaré une seule fois.
    expect(
      (await call(p.cookie, 'POST', '/payments/birth-month', { birthMonth: '1970-01' })).json()
        .error,
    ).toBe('birth_month_already_set');
    expect((await checkout(p.cookie, 'octets-520', { withdrawalWaiver: false })).json().error).toBe(
      'withdrawal_waiver_required',
    );
    expect((await checkout(p.cookie, 'inconnu')).json().error).toBe('unknown_bundle');
    const be = await player('Emile', 'BE');
    await call(be.cookie, 'POST', '/payments/birth-month', { birthMonth: '1990-01' });
    expect((await checkout(be.cookie)).json().error).toBe('country');
    const attempts = await db.execute<{ reason: string }>(
      sql`select reason from payment_attempts order by id`,
    );
    expect(attempts.rows.map((r) => r.reason)).toEqual([
      'birth_month_required',
      'withdrawal_waiver_required',
      'unknown_bundle',
      'country',
    ]);
    // Lot fermé : 404 pour un joueur.
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_PAYMENTS'`);
    expect((await checkout(p.cookie)).statusCode).toBe(404);
  });

  it('pays de facturation ou de la carte hors de France : remboursé, aucun crédit', async () => {
    const p = await adult('Fanny');
    await checkout(p.cookie);
    const id = 'cs_test_' + sessionSeq;
    sessions.set(id, { ...sessions.get(id)!, cardCountry: 'DE' });
    expect((await completed(id)).json().result).toBe('refused_country');
    expect(await octetsOf(p.id)).toBe(0);
    expect(refunds).toEqual([
      {
        pi: 'pi_test_' + sessionSeq,
        reason: 'Paiements ouverts en France seulement',
        idempotencyKey: expect.stringMatching(/^refund-country-\d+$/),
      },
    ]);
    // Relecture de sécurité : le remboursement qui suit ne retire pas des Octets jamais donnés.
    const hook = await webhook('charge.refunded', {
      id: 'ch_test_' + sessionSeq,
      object: 'charge',
      payment_intent: 'pi_test_' + sessionSeq,
      amount_refunded: 499,
    });
    expect(hook.json().result).toBe('refunded_uncredited');
    expect(await octetsOf(p.id)).toBe(0);
    const u = await db.execute(sql`select payments_blocked_at from users where id = ${p.id}`);
    expect(u.rows[0]).toEqual({ payments_blocked_at: null });
  });

  it('remboursement automatique en échec : l’événement rejoué le relance, une seule fois', async () => {
    const p = await adult('Fabien');
    await checkout(p.cookie);
    const id = 'cs_test_' + sessionSeq;
    sessions.set(id, { ...sessions.get(id)!, billingCountry: 'CH' });
    failNextRefund = true;
    const first = await completed(id, 'evt_pays');
    expect(first.statusCode).toBe(500);
    expect(refunds).toHaveLength(0);
    // Stripe renvoie le même événement : il n'a pas été gardé comme traité.
    expect((await completed(id, 'evt_pays')).json().result).toBe('refused_country');
    expect(refunds).toHaveLength(1);
    expect(await octetsOf(p.id)).toBe(0);
  });

  it('montant différent du lot : aucun crédit', async () => {
    const p = await adult('Gilles');
    await checkout(p.cookie);
    const id = 'cs_test_' + sessionSeq;
    sessions.set(id, { ...sessions.get(id)!, amountTotal: 1 });
    expect((await completed(id)).json().result).toBe('amount_mismatch');
    expect(await octetsOf(p.id)).toBe(0);
  });

  it('mineur : accord parental obligatoire, plafond de 30 € par mois, sessions en cours comptées', async () => {
    const p = await player('Hugo');
    await call(p.cookie, 'POST', '/payments/birth-month', { birthMonth: '2009-01' });
    expect((await checkout(p.cookie)).json().error).toBe('parental_consent_required');
    expect((await checkout(p.cookie, 'octets-2200', { parentalConsent: true })).statusCode).toBe(
      200,
    );
    // La session en cours (19,99 €) compte déjà : 19,99 + 9,99 = 29,98 € passe, pas 0,99 € de plus.
    expect((await checkout(p.cookie, 'octets-1080')).statusCode).toBe(200);
    expect((await checkout(p.cookie, 'octets-100')).json().error).toBe('cap_minor');
    const view = (await call(p.cookie, 'GET', '/payments/me')).json();
    expect(view).toMatchObject({
      minor: true,
      parentalConsent: true,
      capCents: 3000,
      spentCents: 2998,
    });
    // Session expirée (plus de 35 minutes) : elle ne compte plus.
    now = new Date(now.getTime() + 40 * 60_000);
    expect((await checkout(p.cookie, 'octets-100')).statusCode).toBe(200);
  });

  it('comptes liés : plafond commun au groupe, plafond mineur dès qu’un compte est mineur', async () => {
    const major = await adult('Ines');
    const minor = await player('Jules');
    await call(minor.cookie, 'POST', '/payments/birth-month', { birthMonth: '2010-06' });
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('77', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary) values ('77', ${major.id}, true), ('77', ${minor.id}, false)
    `);
    expect((await checkout(major.cookie, 'octets-2200')).statusCode).toBe(200);
    await completed('cs_test_' + sessionSeq);
    // 19,99 € déjà payés par le groupe : le compte majeur est lui aussi limité à 30 €
    // (19,99 + 19,99 = 39,98 €), alors qu'il aurait droit à 200 € seul.
    expect((await checkout(major.cookie, 'octets-2200')).json().error).toBe('cap_minor');
    expect((await checkout(minor.cookie, 'octets-100', { parentalConsent: true })).statusCode).toBe(
      200,
    );
  });

  it('comptes liés : deux paiements simultanés ne passent pas le plafond commun ensemble', async () => {
    const major = await adult('Lina');
    const minor = await player('Malo');
    await call(minor.cookie, 'POST', '/payments/birth-month', { birthMonth: '2010-06' });
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('88', 'y')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary) values ('88', ${major.id}, true), ('88', ${minor.id}, false)
    `);
    // 2 × 19,99 € en même temps, plafond du groupe à 30 € : un seul passe.
    const [a, b] = await Promise.all([
      checkout(major.cookie, 'octets-2200'),
      checkout(minor.cookie, 'octets-2200', { parentalConsent: true }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    expect([a.json().error, b.json().error]).toContain('cap_minor');
  });

  it('plafond de 200 € par mois pour tous, rappel à partir de 50 €, nouveau mois', async () => {
    const p = await adult('Karim');
    for (let i = 0; i < 10; i++) {
      expect((await checkout(p.cookie, 'octets-2200')).statusCode).toBe(200);
      await completed('cs_test_' + sessionSeq);
    }
    expect((await checkout(p.cookie, 'octets-100')).json().error).toBe('cap_monthly');
    const view = (await call(p.cookie, 'GET', '/payments/me')).json();
    expect(view).toMatchObject({ spentCents: 19990, reminder: true, remainingCents: 10 });
    now = fromParis(2026, 12, 1, 0, 5);
    expect((await checkout(p.cookie, 'octets-100')).statusCode).toBe(200);
  });

  describe('remboursements et contestations (B3)', () => {
    const paid = async (name: string, bundle = 'octets-520') => {
      const p = await adult(name);
      await checkout(p.cookie, bundle);
      const n = sessionSeq;
      await completed('cs_test_' + n);
      return { ...p, pi: 'pi_test_' + n, charge: 'ch_test_' + n };
    };
    const refunded = (pi: string, charge: string, amount: number) =>
      webhook('charge.refunded', {
        id: charge,
        object: 'charge',
        payment_intent: pi,
        amount_refunded: amount,
      });
    const dispute = (type: string, pi: string, status: string) =>
      webhook(type, { id: 'dp_' + pi, object: 'dispute', payment_intent: pi, status });
    const blocked = async (id: number) =>
      (
        await db.execute<{ reason: string | null }>(
          sql`select payments_blocked_reason as reason from users where id = ${id}`,
        )
      ).rows[0]!.reason;

    it('remboursement total : Octets retirés, journal, statut', async () => {
      const p = await paid('Lea');
      expect((await refunded(p.pi, p.charge, 499)).json().result).toBe('refunded');
      expect(await octetsOf(p.id)).toBe(0);
      const ledger = await db.execute(
        sql`select delta, reason, external_ref from currency_ledger where user_id = ${p.id} order by id`,
      );
      expect(ledger.rows.at(-1)).toEqual({ delta: -520, reason: 'refund', external_ref: p.charge });
      const st = await db.execute(sql`select status, refunded_cents from payments`);
      expect(st.rows[0]).toEqual({ status: 'refunded', refunded_cents: 499 });
      expect(await blocked(p.id)).toBeNull();
    });

    it('remboursement partiel puis total : au prorata, jamais deux fois', async () => {
      const p = await paid('Marc');
      await refunded(p.pi, p.charge, 250);
      expect(await octetsOf(p.id)).toBe(520 - 261);
      // L'événement suivant porte le cumul remboursé : on ne retire que la différence.
      await refunded(p.pi, p.charge, 499);
      expect(await octetsOf(p.id)).toBe(0);
    });

    it('Octets déjà dépensés : solde négatif, achats bloqués jusqu’à régularisation, alerte', async () => {
      const p = await paid('Nina');
      // 420 Octets dépensés (boutique, étape B4) : il en reste 100.
      await db.execute(sql`update users set octets = 100 where id = ${p.id}`);
      await refunded(p.pi, p.charge, 499);
      expect(await octetsOf(p.id)).toBe(-420);
      expect(await blocked(p.id)).toBe('negative_balance');
      expect((await checkout(p.cookie, 'octets-100')).json().error).toBe('blocked');
      const view = (await call(p.cookie, 'GET', '/payments/me')).json();
      expect(view).toMatchObject({ blocked: true, octets: -420 });
    });

    it('contestation : tout est retiré et le compte bloqué ; gagnée : tout revient, débloqué', async () => {
      const p = await paid('Oscar');
      expect((await dispute('charge.dispute.created', p.pi, 'needs_response')).json().result).toBe(
        'disputed',
      );
      expect(await octetsOf(p.id)).toBe(0);
      expect(await blocked(p.id)).toBe('dispute');
      // Une alerte attend dans le dashboard.
      const adminId = (await adult('Staff')).id;
      await db.execute(sql`update users set role = 'admin' where id = ${adminId}`);
      const alerts = (
        await app.inject({
          url: '/admin/alerts',
          headers: { cookie: await staffCookie(db, adminId) },
        })
      ).json().alerts as { level: string; text: string; to: string }[];
      expect(alerts).toContainEqual({
        level: 'urgent',
        text: '1 contestation(s) de paiement en cours',
        to: '/paiements',
      });
      const st = await db.execute(sql`select status, revoked_octets from payments`);
      expect(st.rows[0]).toEqual({ status: 'disputed', revoked_octets: 520 });
      expect((await dispute('charge.dispute.closed', p.pi, 'won')).json().result).toBe(
        'dispute_won',
      );
      expect(await octetsOf(p.id)).toBe(520);
      expect(await blocked(p.id)).toBeNull();
      const ledger = await db.execute<{ reason: string; delta: number }>(
        sql`select reason, delta from currency_ledger where user_id = ${p.id} order by id`,
      );
      expect(ledger.rows.map((r) => [r.reason, r.delta])).toEqual([
        ['purchase', 520],
        ['dispute', -520],
        ['dispute_won', 520],
      ]);
    });

    it('ordre réel de Stripe : contestation AVANT le paiement (carte 0259) → crédit puis retrait, bloqué', async () => {
      const p = await adult('Victor');
      await checkout(p.cookie);
      const n = sessionSeq;
      // La contestation arrive d'abord : le paiement n'a pas encore son PaymentIntent en base.
      const first = await dispute('charge.dispute.created', 'pi_test_' + n, 'needs_response');
      expect(first.json().result).toBe('disputed');
      expect(await octetsOf(p.id)).toBe(0);
      expect(await blocked(p.id)).toBe('dispute');
      // Puis la session payée : déjà traitée, rien n'est crédité en plus.
      expect((await completed('cs_test_' + n)).json().result).toBe('already');
      expect(await octetsOf(p.id)).toBe(0);
    });

    it('événement dont le paiement est introuvable : erreur, Stripe le renverra (jamais perdu)', async () => {
      const res = await webhook(
        'charge.refunded',
        {
          id: 'ch_inconnu',
          object: 'charge',
          payment_intent: 'pi_inconnu',
          amount_refunded: 99,
        },
        'evt_inconnu',
      );
      expect(res.statusCode).toBe(500);
      const kept = await db.execute(sql`select 1 from stripe_events where id = 'evt_inconnu'`);
      expect(kept.rows).toHaveLength(0);
    });

    it('contestation perdue : les Octets ne reviennent pas, le compte reste bloqué', async () => {
      const p = await paid('Paul');
      await dispute('charge.dispute.created', p.pi, 'needs_response');
      expect((await dispute('charge.dispute.closed', p.pi, 'lost')).json().result).toBe('closed');
      expect(await octetsOf(p.id)).toBe(0);
      expect(await blocked(p.id)).toBe('dispute');
    });
  });

  describe('boutique d’Octets : objets fixes, jamais de pack ni de conversion (B4)', () => {
    const credited = async (name: string) => {
      const p = await adult(name);
      await checkout(p.cookie, 'octets-520');
      await completed('cs_test_' + sessionSeq);
      return p;
    };

    it('titre et tenue de Pix achetés : débit, journal, objet obtenu, pas de doublon', async () => {
      const p = await credited('Quentin');
      const list = (await call(p.cookie, 'GET', '/octets/offers')).json();
      expect(list.octets).toBe(520);
      expect(list.offers.map((o: { code: string }) => o.code)).toContain('titre-mecene');
      const title = await call(p.cookie, 'POST', '/octets/offers/titre-mecene');
      expect(title.json()).toEqual({ octets: 420, code: 'titre-mecene' });
      const pix = await call(p.cookie, 'POST', '/octets/offers/pix-echarpe-rouge');
      expect(pix.json()).toEqual({ octets: 220, code: 'pix-echarpe-rouge' });
      expect((await call(p.cookie, 'POST', '/octets/offers/titre-mecene')).json().error).toBe(
        'offer_already_owned',
      );
      expect((await call(p.cookie, 'POST', '/octets/offers/pix-couronne')).json().error).toBe(
        'not_enough_octets',
      );
      const ledger = await db.execute<{ delta: number; reason: string; external_ref: string }>(
        sql`select delta, reason, external_ref from currency_ledger where user_id = ${p.id} and reason = 'spend' order by id`,
      );
      expect(ledger.rows).toEqual([
        { delta: -100, reason: 'spend', external_ref: 'titre-mecene' },
        { delta: -200, reason: 'spend', external_ref: 'pix-echarpe-rouge' },
      ]);
      // Le titre est proposé dans le profil, la tenue dans « Mon Pix ».
      await db.execute(
        sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
      );
      const profile = (await call(p.cookie, 'GET', '/me/profile')).json();
      expect(JSON.stringify(profile)).toContain('Mécène');
      const mine = (await call(p.cookie, 'GET', '/me/pix')).json();
      expect(mine.items.map((i: { code: string }) => i.code)).toContain('shop_red_scarf');
    });

    it('compte bloqué ou solde négatif : aucune dépense', async () => {
      const p = await credited('Romy');
      await db.execute(
        sql`update users set payments_blocked_at = now(), payments_blocked_reason = 'dispute' where id = ${p.id}`,
      );
      expect((await call(p.cookie, 'POST', '/octets/offers/titre-mecene')).json().error).toBe(
        'blocked',
      );
    });

    it('doit échouer si c’est possible : payer un pack en Octets', async () => {
      const p = await credited('Sacha');
      const types = await db.execute<{ id: number }>(
        sql`select id from pack_types where code = 'standard'`,
      );
      const before = await octetsOf(p.id);
      // Champs inventés pour « payer en Octets » : ignorés, le pack vient du stock gratuit.
      for (const body of [
        { useOctets: true, currency: 'octets' },
        { useShards: true, currency: 'octets', octets: 100 },
      ]) {
        await call(p.cookie, 'POST', '/packs/open', {
          packTypeId: types.rows[0]?.id ?? 1,
          idempotencyKey: crypto.randomUUID(),
          ...body,
        });
      }
      expect(await octetsOf(p.id)).toBe(before);
      const spent = await db.execute(
        sql`select 1 from currency_ledger where user_id = ${p.id} and currency = 'octets' and reason <> 'purchase'`,
      );
      expect(spent.rows).toHaveLength(0);
    });

    it('doit échouer si c’est possible : convertir ou transférer des Octets (contrainte de la base)', async () => {
      const p = await credited('Tom');
      for (const reason of [
        'convert',
        'trade',
        'market_sale',
        'pack_purchase',
        'referral',
        'shards',
      ]) {
        await expect(
          db.execute(sql`
            insert into currency_ledger (user_id, currency, delta, reason) values (${p.id}, 'octets', -10, ${reason})
          `),
        ).rejects.toThrow();
      }
    });

    it('objets de profil (12/12) : cadre, fond, dos et avatar animé achetés puis portés', async () => {
      const p = await credited('Tibo');
      // Assez pour tout acheter (test seulement).
      await db.execute(sql`update users set octets = 2000 where id = ${p.id}`);
      await db.execute(
        sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
      );
      const list = (await call(p.cookie, 'GET', '/octets/offers')).json();
      const frame = list.offers.find((o: { code: string }) => o.code === 'cadre-rune');
      expect(frame).toMatchObject({ kind: 'frame', ref: 'shop:frame:rune', owned: false });
      expect(list.offers.find((o: { code: string }) => o.code === 'dos-minuit')).toMatchObject({
        kind: 'card_back',
        ref: 'shop:cardBack:minuit',
      });
      // Pas encore acheté : refusé dans le profil.
      const base = (await call(p.cookie, 'GET', '/me/profile')).json();
      const put = (patch: object) =>
        call(p.cookie, 'PUT', '/me/profile', {
          avatar: base.avatar,
          avatarColor: base.avatarColor,
          titleRef: null,
          privacy: 'public',
          hideActivity: false,
          showcase: [],
          ...patch,
        });
      expect((await put({ frameRef: 'shop:frame:rune' })).json().error).toBe('cosmetic_locked');

      for (const code of ['cadre-rune', 'fond-grille', 'dos-minuit']) {
        expect((await call(p.cookie, 'POST', `/octets/offers/${code}`)).statusCode).toBe(200);
      }
      expect((await call(p.cookie, 'POST', '/octets/offers/cadre-rune')).json().error).toBe(
        'offer_already_owned',
      );
      const owned = (await call(p.cookie, 'GET', '/octets/offers')).json();
      expect(owned.offers.find((o: { code: string }) => o.code === 'cadre-rune').owned).toBe(true);
      const kinds = await db.execute<{ kind: string; cosmetic_ref: string }>(
        sql`select kind, cosmetic_ref from user_cosmetics where user_id = ${p.id} order by kind`,
      );
      expect(kinds.rows).toEqual([
        { kind: 'background', cosmetic_ref: 'shop:background:grille' },
        { kind: 'cardBack', cosmetic_ref: 'shop:cardBack:minuit' },
        { kind: 'frame', cosmetic_ref: 'shop:frame:rune' },
      ]);

      const mine = (await call(p.cookie, 'GET', '/me/profile')).json();
      expect(mine.options.frames.map((f: { ref: string }) => f.ref)).toEqual(['shop:frame:rune']);
      // Un cadre de la boutique n'est pas un badge de saison.
      expect(mine.options.badges.map((f: { ref: string }) => f.ref)).not.toContain(
        'shop:frame:rune',
      );
      const saved = await put({
        frameRef: 'shop:frame:rune',
        backgroundRef: 'shop:background:grille',
        cardBackRef: 'shop:cardBack:minuit',
      });
      expect(saved.statusCode).toBe(200);
      // Champ absent = inchangé.
      expect((await put({})).statusCode).toBe(200);
      const pub = (await call(p.cookie, 'GET', '/profiles/tibo')).json();
      expect(pub).toMatchObject({
        frameRef: 'shop:frame:rune',
        backgroundRef: 'shop:background:grille',
      });
      expect((await call(p.cookie, 'GET', '/me')).json().cardBackRef).toBe('shop:cardBack:minuit');
      // `null` = retiré.
      await put({ cardBackRef: null });
      expect((await call(p.cookie, 'GET', '/me')).json().cardBackRef).toBeNull();

      // Avatar animé : proposé dans les avatars une fois acheté.
      await call(p.cookie, 'POST', '/octets/offers/avatar-fantome');
      expect((await put({ avatar: 'shop:avatar:fantome' })).statusCode).toBe(200);
    });

    it('dates de vente : hors période, ni montrée ni achetable', async () => {
      const p = await credited('Ulysse');
      try {
        await db.execute(sql`
          update shop_offers set available_from = ${new Date(now.getTime() + 86_400_000).toISOString()}::timestamptz
          where code = 'cadre-or'
        `);
        await db.execute(sql`
          update shop_offers set available_until = ${new Date(now.getTime() - 1000).toISOString()}::timestamptz
          where code = 'cadre-damier'
        `);
        await db.execute(sql`
          update shop_offers set available_until = ${new Date(now.getTime() + 86_400_000).toISOString()}::timestamptz
          where code = 'cadre-braise'
        `);
        const list = (await call(p.cookie, 'GET', '/octets/offers')).json();
        const codes = list.offers.map((o: { code: string }) => o.code);
        expect(codes).not.toContain('cadre-or');
        expect(codes).not.toContain('cadre-damier');
        expect(
          list.offers.find((o: { code: string }) => o.code === 'cadre-braise').until,
        ).toBeTruthy();
        for (const code of ['cadre-or', 'cadre-damier']) {
          expect((await call(p.cookie, 'POST', `/octets/offers/${code}`)).json().error).toBe(
            'offer_not_found',
          );
        }
        expect(await octetsOf(p.id)).toBe(520);
      } finally {
        await db.execute(sql`
          update shop_offers set available_from = null, available_until = null
          where code in ('cadre-or', 'cadre-damier', 'cadre-braise')
        `);
      }
    });
  });

  describe('dashboard → Paiements (B5)', () => {
    async function staff(role: 'admin' | 'moderator') {
      const p = await adult(`Staff${role}`);
      await db.execute(sql`update users set role = ${role} where id = ${p.id}`);
      const cookie = await staffCookie(db, p.id);
      return (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
        app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    }

    it('admins seulement : un modérateur est refusé', async () => {
      const mod = await staff('moderator');
      expect((await mod('GET', '/admin/payments/overview')).statusCode).toBe(403);
    });

    it('vue d’ensemble, recherche, remboursement manuel (Stripe puis webhook), déblocage, offre', async () => {
      const admin = await staff('admin');
      const p = await adult('Ursule');
      await checkout(p.cookie, 'octets-1080');
      const n = sessionSeq;
      await completed('cs_test_' + n);
      const overview = (await admin('GET', '/admin/payments/overview')).json();
      expect(overview).toMatchObject({ revenue_month: 999, purchases_month: 1, available: true });
      const list = (await admin('GET', '/admin/payments?q=urs')).json();
      expect(list.payments).toHaveLength(1);
      const id = list.payments[0].id;
      // Raison obligatoire.
      expect(
        (await admin('POST', `/admin/payments/${id}/refund`, { reason: 'x' })).statusCode,
      ).toBe(400);
      const refund = await admin('POST', `/admin/payments/${id}/refund`, {
        reason: 'Achat par erreur, demande du joueur',
        cents: 500,
      });
      expect(refund.json()).toMatchObject({ cents: 500 });
      expect(refunds.at(-1)).toMatchObject({
        pi: 'pi_test_' + n,
        cents: 500,
        idempotencyKey: `admin-refund-${id}-0-500`,
      });
      // Les Octets ne bougent qu'au webhook de Stripe.
      expect(await octetsOf(p.id)).toBe(1080);
      await webhook('charge.refunded', {
        id: 'ch_test_' + n,
        object: 'charge',
        payment_intent: 'pi_test_' + n,
        amount_refunded: 500,
      });
      expect(await octetsOf(p.id)).toBe(1080 - Math.ceil((1080 * 500) / 999));
      // Journal du dashboard.
      // Journal du dashboard (écrit après la réponse : on attend un instant).
      await new Promise((r) => setTimeout(r, 200));
      const log = await db.execute<{ route: string; reason: string }>(sql`
        select details ->> 'route' as route, details -> 'body' ->> 'reason' as reason from moderation_log
        where action = 'admin_request' and details ->> 'route' like '/admin/payments/%/refund'
      `);
      expect(log.rows.at(-1)).toEqual({
        route: '/admin/payments/:id/refund',
        reason: 'Achat par erreur, demande du joueur',
      });

      // Déblocage : refusé tant que le solde est négatif.
      await db.execute(
        sql`update users set octets = -10, payments_blocked_at = now(), payments_blocked_reason = 'negative_balance' where id = ${p.id}`,
      );
      const body = { reason: 'Régularisé par virement' };
      expect((await admin('POST', `/admin/payments/users/${p.id}/unblock`, body)).statusCode).toBe(
        409,
      );
      await db.execute(sql`update users set octets = 0 where id = ${p.id}`);
      expect((await admin('POST', `/admin/payments/users/${p.id}/unblock`, body)).json()).toEqual({
        unblocked: true,
      });

      const offer = await admin('PUT', '/admin/payments/offers/titre-mecene', {
        name: 'Titre « Mécène »',
        priceOctets: 120,
        active: false,
      });
      expect(offer.json().offer).toMatchObject({ priceOctets: 120, active: false });
      const shop = (await call(p.cookie, 'GET', '/octets/offers')).json();
      expect(shop.offers.map((o: { code: string }) => o.code)).not.toContain('titre-mecene');
      await admin('PUT', '/admin/payments/offers/titre-mecene', {
        name: 'Titre « Mécène »',
        priceOctets: 100,
        active: true,
      });
    });

    it('création d’une offre (12/12) : catalogue, contrôles, dates, puis en vente', async () => {
      const admin = await staff('admin');
      const p = await adult('Victor');
      const listed = (await admin('GET', '/admin/payments/offers')).json();
      expect(listed.catalog.frame.map((c: { code: string }) => c.code)).toContain('neon');
      expect(listed.catalog.pix.map((c: { code: string }) => c.code)).toContain('shop_red_scarf');
      const body = {
        code: 'cadre-neon-noel',
        kind: 'frame',
        ref: 'neon',
        name: 'Cadre néon de Noël',
        priceOctets: 350,
        active: true,
      };
      try {
        expect(
          (await admin('POST', '/admin/payments/offers', { ...body, ref: 'nope' })).json(),
        ).toEqual({
          error: 'offer_ref_unknown',
        });
        // Une tenue qui n'est pas « boutique » (passe, saison) ne se vend jamais.
        const notShop = await db.execute<{ code: string }>(
          sql`select code from pix_items where source <> 'shop' and slot <> 'mood' limit 1`,
        );
        expect(
          (
            await admin('POST', '/admin/payments/offers', {
              ...body,
              kind: 'pix',
              ref: notShop.rows[0]!.code,
            })
          ).json().error,
        ).toBe('offer_ref_unknown');
        expect(
          (
            await admin('POST', '/admin/payments/offers', {
              ...body,
              availableFrom: '2026-12-25T00:00:00Z',
              availableUntil: '2026-12-01T00:00:00Z',
            })
          ).json().error,
        ).toBe('offer_dates');
        // Pas de pack : le type est fermé.
        expect(
          (await admin('POST', '/admin/payments/offers', { ...body, kind: 'pack' })).statusCode,
        ).toBe(400);

        const created = await admin('POST', '/admin/payments/offers', {
          ...body,
          availableUntil: '2026-12-31T23:00:00Z',
        });
        expect(created.json().offer).toMatchObject({ code: 'cadre-neon-noel', priceOctets: 350 });
        expect((await admin('POST', '/admin/payments/offers', body)).json().error).toBe(
          'offer_exists',
        );
        const shop = (await call(p.cookie, 'GET', '/octets/offers')).json();
        expect(
          shop.offers.find((o: { code: string }) => o.code === 'cadre-neon-noel'),
        ).toMatchObject({
          ref: 'shop:frame:neon',
          until: expect.any(String),
        });
        // Modification : dates incohérentes refusées, sinon gardées si absentes.
        expect(
          (
            await admin('PUT', '/admin/payments/offers/cadre-neon-noel', {
              name: 'Cadre néon de Noël',
              priceOctets: 300,
              active: true,
              availableFrom: '2027-02-01T00:00:00Z',
            })
          ).json().error,
        ).toBe('offer_dates');
        const edited = await admin('PUT', '/admin/payments/offers/cadre-neon-noel', {
          name: 'Cadre néon de Noël',
          priceOctets: 300,
          active: true,
        });
        expect(edited.json().offer).toMatchObject({ priceOctets: 300 });
        expect(edited.json().offer.availableUntil).toBeTruthy();
      } finally {
        await db.execute(sql`delete from shop_offers where code = 'cadre-neon-noel'`);
      }
    });
  });

  it('formulaire intégré : secret client et clé publique, retour vers Mes achats', async () => {
    gateway.publishableKey = 'pk_test_pixpedia';
    try {
      const p = await adult('Iris');
      const res = await checkout(p.cookie);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.url).toBeUndefined();
      expect(body.clientSecret).toMatch(/^cs_test_\d+_secret_test$/);
      expect(body.publishableKey).toBe('pk_test_pixpedia');
      expect(lastCheckout!.returnUrl).toMatch(
        new RegExp(`/achats\\?paiement=${body.paymentId}&session_id=\\{CHECKOUT_SESSION_ID\\}$`),
      );
      // Le crédit vient toujours du webhook seul.
      expect(await octetsOf(p.id)).toBe(0);
    } finally {
      gateway.publishableKey = null;
    }
  });
});

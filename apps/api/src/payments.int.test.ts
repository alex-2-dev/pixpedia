import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { fromParis } from '@pixpedia/shared';
import { buildApp } from './app';
import { verifyStripeEvent, type PaidSession, type StripeGateway } from './services/stripe';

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
  const refunds: { pi: string; cents?: number; reason: string }[] = [];
  let sessionSeq = 0;
  let eventSeq = 0;

  const gateway: StripeGateway = {
    async createCheckout(i) {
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
      });
      return { id, url: `https://checkout.stripe.com/c/pay/${id}` };
    },
    async retrieveSession(id) {
      const s = sessions.get(id);
      if (!s) throw new Error('session inconnue');
      return s;
    },
    async refund(pi, opts) {
      refunds.push({ pi, ...opts });
      return { id: `re_${refunds.length}` };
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
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
      stripe: gateway,
      publicUrl: 'https://jeu.test',
      mailer: { configured: true, send: async (m) => (sent.push(m), true) },
    });
  });

  afterAll(async () => {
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
  const call = (cookie: string, method: 'GET' | 'POST', path: string, payload?: object) =>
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
      { pi: 'pi_test_' + sessionSeq, reason: 'Paiements ouverts en France seulement' },
    ]);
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
});

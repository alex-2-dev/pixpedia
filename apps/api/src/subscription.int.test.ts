import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  drawPool,
  drawPoolCounts,
  games,
  packTypes,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  DEFAULT_RARITY_PARAMS,
  FAMILY_KEYS,
  RARITY_KEYS,
  fromParis,
  perCardSlots,
} from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import type {
  PaidInvoice,
  PaidSession,
  StripeGateway,
  SubscriptionCheckoutInput,
  SubscriptionInfo,
} from './services/stripe';

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'whsec_test_pixpedia_plus';
const DAY = 86_400_000;

/**
 * Abonnement Pixpedia+ (12/12, `FEATURE_SUBSCRIPTION`) : souscription, crédit des Octets par
 * facture payée (une seule fois), renouvellement, résiliation et reprise, remboursement et pays,
 * avantages (sans pub, badge, vitrine, pack abonné lié). Événements SIGNÉS par le vrai SDK ;
 * passerelle Stripe simulée (aucun appel réseau).
 */
describe.skipIf(!url)('Pixpedia+ : abonnement Stripe (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = fromParis(2026, 12, 12, 20);
  let subscriberTypeId = 0;
  const sent: { to: string; subject: string; text: string }[] = [];
  const sessions = new Map<string, PaidSession>();
  const invoices = new Map<string, PaidInvoice>();
  const subs = new Map<string, SubscriptionInfo>();
  const refunds: { pi: string; idempotencyKey?: string }[] = [];
  const canceledNow: string[] = [];
  let lastSub: SubscriptionCheckoutInput | null = null;
  let seq = 0;
  let eventSeq = 0;

  const gateway: StripeGateway = {
    publishableKey: 'pk_test_pixpedia',
    async createCheckout() {
      throw new Error('pas de lot d’Octets ici');
    },
    async createSubscriptionCheckout(i) {
      lastSub = i;
      const id = `cs_sub_${++seq}`;
      return { id, clientSecret: `${id}_secret` };
    },
    async retrieveSession(id) {
      const s = sessions.get(id);
      if (!s) throw new Error('session inconnue');
      return s;
    },
    async retrieveInvoice(id) {
      const inv = invoices.get(id);
      if (!inv) throw new Error('facture inconnue');
      return inv;
    },
    async retrieveSubscription(id) {
      const s = subs.get(id);
      if (!s) throw new Error('abonnement inconnu');
      return s;
    },
    async setCancelAtPeriodEnd(id, cancel) {
      const s = subs.get(id)!;
      s.cancelAtPeriodEnd = cancel;
      return { ...s };
    },
    async cancelNow(id) {
      canceledNow.push(id);
      subs.get(id)!.status = 'canceled';
    },
    async portalUrl(customerId) {
      return `https://billing.stripe.com/p/session/${customerId}`;
    },
    async refund(pi, opts) {
      refunds.push({ pi, idempotencyKey: opts.idempotencyKey });
      return { id: `re_${refunds.length}` };
    },
    async paymentIdForIntent() {
      return null;
    },
    constructEvent(rawBody, signature) {
      return Stripe.webhooks.constructEvent(rawBody, signature, SECRET);
    },
  };

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, seasons, events, draw_pool, draw_pool_counts, pack_types, cards, series, games, feature_flags, economy_config restart identity cascade`,
    );
    // Pool du pack classique (le pack abonné tire dedans) : 5 cartes par rareté.
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    const [standard] = await db
      .insert(packTypes)
      .values({ code: 'standard', name: 'Pack standard', odds: perCardSlots({ starter: 100 }) })
      .returning();
    const [sub] = await db
      .insert(packTypes)
      .values({
        code: 'subscriber',
        name: 'Pack abonné',
        odds: perCardSlots({ starter: 100 }),
        isActive: false,
      })
      .returning();
    subscriberTypeId = sub!.id;
    for (const [ri, rarity] of RARITY_KEYS.entries()) {
      for (let n = 1; n <= 5; n++) {
        const id = ri * 100 + n;
        await db.insert(games).values({
          id,
          name: `${rarity} ${n}`,
          slug: `jeu-${id}`,
          isKnown: true,
          status: 'eligible',
        });
        await db.insert(cards).values({
          id,
          seriesId: s!.id,
          gameId: id,
          number: id,
          rarity,
          scoreAtPrint: 0,
          atk: 50,
          def: 50,
          hp: 50,
          spd: 50,
          family: FAMILY_KEYS[n % 6]!,
        });
        await db.insert(drawPool).values({ packTypeId: standard!.id, rarity, idx: n, cardId: id });
      }
      await db.insert(drawPoolCounts).values({ packTypeId: standard!.id, rarity, n: 5 });
    }
    settings = createSettings(db, 0);
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
      stripe: gateway,
      stripeTestCardsAnyCountry: false,
      publicUrl: 'https://jeu.test',
      mailer: { configured: true, send: async (m) => (sent.push(m), true) },
    });
  });

  afterAll(async () => {
    await settleAchievements();
    await db?.execute(sql`truncate moderation_log, stripe_events`);
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await settleAchievements();
    await db.execute(
      sql`truncate users, subscriptions, feature_flags, economy_config, stripe_events, discord_accounts restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_SUBSCRIPTION', true), ('FEATURE_SUBSCRIBER_PACK', true), ('FEATURE_COMMUNITY', true)`,
    );
    now = fromParis(2026, 12, 12, 20);
    sent.length = 0;
    refunds.length = 0;
    canceledNow.length = 0;
    sessions.clear();
    invoices.clear();
    subs.clear();
  });

  async function adult(name: string, country = 'FR') {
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
    const p = { cookie: `${c.name}=${c.value}`, id: res.json().user.id as number };
    await db.execute(sql`update users set birth_month = '1990-05-01' where id = ${p.id}`);
    return p;
  }
  const call = (cookie: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) =>
    app.inject({ method, url: path, headers: { cookie }, ...(payload ? { payload } : {}) });
  const octetsOf = async (id: number) =>
    (await db.execute<{ octets: number }>(sql`select octets from users where id = ${id}`)).rows[0]!
      .octets;

  async function webhook(type: string, object: Record<string, unknown>) {
    const payload = JSON.stringify({
      id: `evt_sub_${++eventSeq}`,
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

  /** Souscription complète comme chez Stripe : session payée, puis facture du premier mois. */
  async function subscribe(p: { cookie: string; id: number }, country = 'FR') {
    const res = await call(p.cookie, 'POST', '/subscription/checkout', { withdrawalWaiver: true });
    expect(res.statusCode, res.body).toBe(200);
    const { paymentId } = res.json();
    const subId = `sub_${p.id}`;
    subs.set(subId, {
      id: subId,
      customerId: `cus_${p.id}`,
      status: 'active',
      cancelAtPeriodEnd: false,
      metadata: { userId: String(p.id), paymentId: String(paymentId) },
    });
    const sessionId = `cs_sub_${seq}`;
    sessions.set(sessionId, {
      id: sessionId,
      paymentStatus: 'paid',
      clientReferenceId: String(paymentId),
      amountTotal: 499,
      paymentIntentId: null,
      chargeId: null,
      receiptUrl: null,
      billingCountry: country,
      cardCountry: country,
      invoiceId: null,
      invoiceNumber: null,
      invoiceUrl: null,
      invoicePdf: null,
      mode: 'subscription',
      subscriptionId: subId,
      customerId: `cus_${p.id}`,
    });
    expect(
      (
        await webhook('checkout.session.completed', { id: sessionId, object: 'checkout.session' })
      ).json().result,
    ).toBe('subscription_linked');
    return { subId, paymentId: paymentId as number };
  }

  function invoice(
    subId: string,
    n: number,
    opts: {
      reason?: string;
      country?: string;
      periodEnd?: Date;
      paymentId?: number;
      amount?: number;
    } = {},
  ) {
    const id = `in_${subId}_${n}`;
    invoices.set(id, {
      id,
      status: 'paid',
      subscriptionId: subId,
      customerId: subs.get(subId)!.customerId,
      metadata: subs.get(subId)!.metadata,
      billingReason: opts.reason ?? (n === 1 ? 'subscription_create' : 'subscription_cycle'),
      amountPaid: opts.amount ?? 499,
      periodEnd: opts.periodEnd ?? new Date(now.getTime() + 30 * DAY),
      paymentIntentId: `pi_${subId}_${n}`,
      chargeId: `ch_${subId}_${n}`,
      receiptUrl: `https://pay.stripe.com/receipts/${id}`,
      billingCountry: opts.country ?? 'FR',
      cardCountry: opts.country ?? 'FR',
      number: `PIX-${n}`,
      hostedUrl: `https://invoice.stripe.com/i/${id}`,
      pdf: null,
    });
    return webhook('invoice.paid', { id, object: 'invoice' });
  }

  it('souscription : formulaire intégré, rien avant la facture, 150 Octets au 1er mois payé', async () => {
    const p = await adult('Abo');
    const view = (await call(p.cookie, 'GET', '/subscription')).json();
    expect(view).toMatchObject({
      name: 'Pixpedia+',
      priceCents: 499,
      monthlyOctets: 150,
      active: false,
    });
    const { subId, paymentId } = await subscribe(p);
    expect(lastSub).toMatchObject({ cents: 499, octets: 150, customerId: null });
    expect(lastSub!.returnUrl).toContain('/abonnement?paiement=');
    // La session seule ne crédite rien.
    expect(await octetsOf(p.id)).toBe(0);

    const res = await invoice(subId, 1);
    expect(res.json().result).toBe('subscription_credited');
    expect(await octetsOf(p.id)).toBe(150);
    const pay = await db.execute<{ id: number; status: string; bundle_code: string }>(
      sql`select id::int as id, status, bundle_code from payments where user_id = ${p.id}`,
    );
    // Le paiement en attente du lancement devient le 1er mois (pas de doublon).
    expect(pay.rows).toEqual([{ id: paymentId, status: 'paid', bundle_code: 'pixpedia-plus' }]);
    const led = await db.execute<{ reason: string; delta: number }>(
      sql`select reason, delta from currency_ledger where user_id = ${p.id} and currency = 'octets'`,
    );
    expect(led.rows).toEqual([{ reason: 'subscription', delta: 150 }]);
    expect(sent.some((m) => /bienvenue dans Pixpedia\+/.test(m.subject))).toBe(true);

    // Même facture renvoyée par Stripe (autre événement) : jamais deux crédits.
    expect(
      (await webhook('invoice.paid', { id: `in_${subId}_1`, object: 'invoice' })).json().result,
    ).toBe('already');
    expect(await octetsOf(p.id)).toBe(150);

    const after = (await call(p.cookie, 'GET', '/subscription')).json();
    expect(after.active).toBe(true);
    expect(after.subscription).toMatchObject({
      status: 'active',
      live: true,
      cancelAtPeriodEnd: false,
    });
  });

  it('renouvellement : une ligne et 150 Octets par mois, avantages prolongés', async () => {
    const p = await adult('Renouv');
    const { subId } = await subscribe(p);
    await invoice(subId, 1, { periodEnd: new Date(now.getTime() + 30 * DAY) });
    now = new Date(now.getTime() + 30 * DAY + 60_000);
    await invoice(subId, 2, { periodEnd: new Date(now.getTime() + 31 * DAY) });
    expect(await octetsOf(p.id)).toBe(300);
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from payments where user_id = ${p.id} and status = 'paid'`,
    );
    expect(rows[0]!.n).toBe(2);
    expect((await call(p.cookie, 'GET', '/subscription')).json().active).toBe(true);
    expect(sent.some((m) => /renouvelé/.test(m.subject))).toBe(true);
  });

  it('un seul abonnement vivant ; résiliation en fin de période puis reprise', async () => {
    const p = await adult('Resil');
    const { subId } = await subscribe(p);
    await invoice(subId, 1);
    const again = await call(p.cookie, 'POST', '/subscription/checkout', {
      withdrawalWaiver: true,
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('already_subscribed');

    const cancel = await call(p.cookie, 'POST', '/subscription/cancel');
    expect(cancel.json().cancelAtPeriodEnd).toBe(true);
    // Résilié : les avantages courent jusqu'à la fin du mois payé.
    expect((await call(p.cookie, 'GET', '/subscription')).json()).toMatchObject({
      active: true,
      subscription: { cancelAtPeriodEnd: true },
    });
    expect((await call(p.cookie, 'POST', '/subscription/resume')).json().cancelAtPeriodEnd).toBe(
      false,
    );
    // Fin réelle chez Stripe, après la période : plus d'avantages.
    now = new Date(now.getTime() + 31 * DAY);
    await webhook('customer.subscription.deleted', {
      id: subId,
      object: 'subscription',
      customer: `cus_${p.id}`,
      status: 'canceled',
      cancel_at_period_end: false,
      metadata: { userId: String(p.id) },
    });
    const view = (await call(p.cookie, 'GET', '/subscription')).json();
    expect(view.active).toBe(false);
    expect(view.subscription.status).toBe('canceled');
    expect((await call(p.cookie, 'POST', '/subscription/portal')).json().url).toContain(
      `cus_${p.id}`,
    );
  });

  it('pays hors de France : aucun Octet, remboursé et arrêté tout de suite', async () => {
    const p = await adult('Etranger');
    const { subId } = await subscribe(p);
    expect((await invoice(subId, 1, { country: 'BE' })).json().result).toBe('refused_country');
    expect(await octetsOf(p.id)).toBe(0);
    expect(refunds).toEqual([
      { pi: `pi_${subId}_1`, idempotencyKey: expect.stringMatching(/^refund-country-/) },
    ]);
    expect(canceledNow).toEqual([subId]);
    expect((await call(p.cookie, 'GET', '/subscription')).json().active).toBe(false);
  });

  it('seuls la souscription et le renouvellement au prix de l’abonnement créditent', async () => {
    const p = await adult('Prorata');
    const { subId } = await subscribe(p);
    await invoice(subId, 1);
    expect(await octetsOf(p.id)).toBe(150);
    // Facture de prorata (changement d'abonnement) : notée, aucun Octet.
    expect(
      (await invoice(subId, 2, { reason: 'subscription_update', amount: 1 })).json().result,
    ).toBe('amount_mismatch');
    // Renouvellement d'un autre montant que le prix enregistré : aucun Octet.
    expect((await invoice(subId, 3, { amount: 100 })).json().result).toBe('amount_mismatch');
    expect(await octetsOf(p.id)).toBe(150);
    expect((await invoice(subId, 4)).json().result).toBe('subscription_credited');
    expect(await octetsOf(p.id)).toBe(300);
  });

  it('renouvellement : compte bloqué ou plafond du mois atteint → remboursé et arrêté', async () => {
    const p = await adult('Plafond');
    const { subId } = await subscribe(p);
    await invoice(subId, 1);
    await db.execute(
      sql`update users set payments_blocked_at = now(), payments_blocked_reason = 'dispute' where id = ${p.id}`,
    );
    expect((await invoice(subId, 2)).json().result).toBe('cap_refused');
    expect(await octetsOf(p.id)).toBe(150);
    expect(refunds).toEqual([
      { pi: `pi_${subId}_2`, idempotencyKey: expect.stringMatching(/^refund-cap-/) },
    ]);
    expect(canceledNow).toEqual([subId]);
    expect((await call(p.cookie, 'GET', '/subscription')).json().active).toBe(false);

    // Plafond mineur (30 €) : un mineur qui a déjà dépensé 29 € ce mois-ci.
    const m = await adult('Mineur');
    await db.execute(
      sql`update users set birth_month = '2010-01-01', parental_consent_at = now() where id = ${m.id}`,
    );
    const { subId: subM } = await subscribe(m);
    await invoice(subM, 1);
    await db.execute(sql`
      insert into payments (user_id, bundle_code, cents, octets, status, withdrawal_waiver_at, paid_at, created_at)
      values (${m.id}, 'octets-2200', 2500, 2200, 'paid', now(), ${now.toISOString()}::timestamptz, now())
    `);
    expect((await invoice(subM, 2)).json().result).toBe('cap_refused');
  });

  it('mois remboursé en entier : Octets retirés, avantages arrêtés', async () => {
    const p = await adult('Rembourse');
    const { subId } = await subscribe(p);
    await invoice(subId, 1);
    const res = await webhook('charge.refunded', {
      id: `ch_${subId}_1`,
      object: 'charge',
      payment_intent: `pi_${subId}_1`,
      amount_refunded: 499,
    });
    expect(res.json().result).toBe('refunded');
    expect(await octetsOf(p.id)).toBe(0);
    expect(canceledNow).toEqual([subId]);
    expect((await call(p.cookie, 'GET', '/subscription')).json().active).toBe(false);
  });

  /** Pack abonné dans « Tous les packs » de l'accueil ; absent si le lot est fermé. */
  const vipSlot = async (p: { cookie: string }) =>
    (await call(p.cookie, 'GET', '/me/pack-stock'))
      .json()
      .packs.find((x: { code: string }) => x.code === 'subscriber');

  it('avantages : sans pub, badge, vitrine de 12, pack abonné de 8 cartes liées, 4 par jour toutes les 3 h', async () => {
    const p = await adult('Avantages');
    const before = (await call(p.cookie, 'GET', '/ads/config')).json();
    expect(before.adsFree).toBe(false);
    expect(await vipSlot(p)).toMatchObject({ count: 0 });

    const { subId } = await subscribe(p);
    await invoice(subId, 1);
    expect((await call(p.cookie, 'GET', '/ads/config')).json().adsFree).toBe(true);
    expect((await call(p.cookie, 'GET', '/profiles/Avantages')).json().subscriber).toBe(true);
    expect((await call(p.cookie, 'GET', '/me/profile')).json().showcaseSize).toBe(12);

    expect(await vipSlot(p)).toMatchObject({
      packTypeId: subscriberTypeId,
      count: 1,
      nextAt: null,
    });
    // Fiche publique du pack (taux réellement tirés, audit A3) : 8 emplacements.
    const fiche = (await call(p.cookie, 'GET', `/packs/${subscriberTypeId}`)).json();
    expect(fiche.code).toBe('subscriber');
    expect(fiche.odds).toHaveLength(8);
    const open = await call(p.cookie, 'POST', '/packs/open', {
      packTypeId: subscriberTypeId,
      idempotencyKey: randomUUID(),
    });
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json().total).toBe(8);
    // Anti-fuite : rien de révélé à l'ouverture.
    expect(open.json().revealed).toEqual([]);
    await call(p.cookie, 'POST', `/packs/openings/${open.json().openingId}/reveal-all`);
    const owned = await db.execute<{ is_bound: boolean; vip: boolean }>(
      sql`select is_bound, vip from user_cards where user_id = ${p.id}`,
    );
    expect(owned.rows.length).toBeGreaterThan(0);
    // Variante VIP (cadre or de la maquette), toujours liée.
    expect(owned.rows.every((r) => r.is_bound && r.vip)).toBe(true);
    const codex = (await call(p.cookie, 'GET', '/collection?pageSize=50')).json();
    expect(codex.cards.length).toBeGreaterThan(0);
    expect(
      codex.cards.every(
        (c: { vip: boolean; copyEdition: string }) => c.vip && c.copyEdition === 'vip',
      ),
    ).toBe(true);

    const openSub = () =>
      call(p.cookie, 'POST', '/packs/open', {
        packTypeId: subscriberTypeId,
        idempotencyKey: randomUUID(),
      });
    // 1er pack à 20 h (12/12) : le suivant 3 h plus tard.
    const tooSoon = await openSub();
    expect(tooSoon.statusCode).toBe(409);
    expect(tooSoon.json().error).toBe('subscriber_pack_wait');
    expect(await vipSlot(p)).toMatchObject({
      count: 0,
      nextAt: fromParis(2026, 12, 12, 23).toISOString(),
    });
    now = fromParis(2026, 12, 12, 23);
    expect((await openSub()).statusCode).toBe(200);
    // Le 13/12 : 4 packs (2 h, 5 h, 8 h, 11 h), pas un 5e le même jour.
    for (const h of [2, 5, 8, 11]) {
      now = fromParis(2026, 12, 13, h);
      const r = await openSub();
      expect(r.statusCode, `${h} h : ${r.body}`).toBe(200);
    }
    now = fromParis(2026, 12, 13, 18);
    const fifth = await openSub();
    expect(fifth.statusCode).toBe(409);
    expect(fifth.json().error).toBe('subscriber_pack_used');
    expect(await vipSlot(p)).toMatchObject({ count: 0 });

    // Lendemain (heure de Paris) : de nouveaux packs.
    now = fromParis(2026, 12, 14, 0, 1);
    expect(await vipSlot(p)).toMatchObject({ count: 1 });
  });

  it('vitrine : 7 cartes acceptées pour un abonné, refusées (6 au plus) sans abonnement', async () => {
    const p = await adult('Vitrine');
    // 7 exemplaires distincts (cartes du pool de test).
    await db.execute(sql`
      insert into user_cards (user_id, card_id, quantity)
      select ${p.id}, c.id, 1 from cards c order by c.id limit 7
    `);
    const { rows } = await db.execute<{ id: number }>(
      sql`select id::int from user_cards where user_id = ${p.id} order by id`,
    );
    expect(rows).toHaveLength(7);
    const profile = {
      avatar: 'logo',
      avatarColor: '#4FE3D1',
      titleRef: null,
      privacy: 'public',
      hideActivity: false,
      showcase: rows.map((r) => r.id),
    };
    expect((await call(p.cookie, 'PUT', '/me/profile', profile)).json().error).toBe(
      'showcase_too_big',
    );
    const { subId } = await subscribe(p);
    await invoice(subId, 1);
    expect((await call(p.cookie, 'PUT', '/me/profile', profile)).statusCode).toBe(200);
    const pub = (await call(p.cookie, 'GET', '/profiles/Vitrine')).json();
    expect(pub.showcase).toHaveLength(7);
  });

  it('pack abonné : réservé aux abonnés, lot fermé = invisible pour un joueur', async () => {
    const p = await adult('NonAbo');
    const res = await call(p.cookie, 'POST', '/packs/open', {
      packTypeId: subscriberTypeId,
      idempotencyKey: randomUUID(),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('not_subscriber');

    const q = await adult('Ferme');
    const { subId } = await subscribe(q);
    await invoice(subId, 1);
    await db.execute(
      sql`update feature_flags set enabled = false where key = 'FEATURE_SUBSCRIBER_PACK'`,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(await vipSlot(q)).toBeUndefined();
  });

  it('lot Pixpedia+ fermé : 404 pour un joueur', async () => {
    await db.execute(
      sql`update feature_flags set enabled = false where key = 'FEATURE_SUBSCRIPTION'`,
    );
    const p = await adult('Closed');
    expect((await call(p.cookie, 'GET', '/subscription')).statusCode).toBe(404);
  });
});

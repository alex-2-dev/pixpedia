import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Octets de bout en bout avec le VRAI Stripe en mode test (chantier B7) : page Stripe Checkout,
 * webhooks relayés par le Stripe CLI (`pixpedia-stripe-listen`, voir docs/legal/monetisation.md).
 * Achat (carte 4242), remboursement depuis le dashboard, contestation (carte 0259).
 * Ignoré sans STRIPE_E2E=1 (il faut le relais et l'accès à Stripe).
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
let flagBefore: boolean | null = null;

test.skip(!process.env.STRIPE_E2E, 'STRIPE_E2E=1 et le relais Stripe CLI sont nécessaires');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const { rows } = await pool.query<{ enabled: boolean }>(
    `select enabled from feature_flags where key = 'FEATURE_PAYMENTS'`,
  );
  flagBefore = rows[0]?.enabled ?? null;
  await pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_PAYMENTS', true)
     on conflict (key) do update set enabled = true`,
  );
});
test.afterAll(async () => {
  if (created.length) {
    await pool.query(`delete from payments where user_id = any($1::int[])`, [created]);
    await pool.query(`delete from users where id = any($1::int[])`, [created]);
  }
  await pool.query(
    flagBefore === null
      ? `delete from feature_flags where key = 'FEATURE_PAYMENTS'`
      : `update feature_flags set enabled = $1 where key = 'FEATURE_PAYMENTS'`,
    flagBefore === null ? [] : [flagBefore],
  );
  await pool.end();
});

async function account(page: Page, role = 'player') {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.85.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('http://localhost:5186/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `stripe_${id}`,
      email: `stripe_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  await pool.query(`update users set role = $2 where id = $1`, [userId, role]);
  return { userId, username: `stripe_${id}` };
}

const octetsOf = async (userId: number) =>
  (await pool.query<{ octets: number }>(`select octets from users where id = $1`, [userId]))
    .rows[0]!.octets;

/** Achat sur la vraie page Stripe Checkout (mode test). */
async function buyOnStripe(page: Page, card: string, shot?: string) {
  await page.goto('http://localhost:5186/octets');
  // Page chargée : soit le mois de naissance à donner, soit déjà les lots.
  await expect(
    page.getByLabel(/Ton mois de naissance/).or(page.getByTestId('buy-octets-100')),
  ).toBeVisible();
  if (await page.getByLabel(/Ton mois de naissance/).isVisible()) {
    await page.getByLabel(/Ton mois de naissance/).fill('1990-05');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
  }
  await page.getByLabel(/renonce expressément/).check();
  await page.getByTestId('buy-octets-100').click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
  // Le formulaire de Stripe est dans un cadre (Payment Element).
  const frame = page.frameLocator('iframe[src*="elements-inner-habanero"]');
  await frame.getByText('Carte bancaire', { exact: true }).click();
  await frame.locator('#payment-numberInput').fill(card);
  await frame.locator('#payment-expiryInput').fill('12 / 34');
  await frame.locator('#payment-cvcInput').fill('123');
  const link = frame.locator('#payment-linkOptInInput');
  if (await link.isChecked().catch(() => false)) await link.uncheck();
  await frame.locator('#billingAddress-nameInput').fill('Test Pixpedia');
  await frame.locator('#billingAddress-countryInput').selectOption('FR');
  await frame.locator('#billingAddress-addressLine1Input').fill('1 rue de la Paix');
  await page.keyboard.press('Escape');
  await frame.locator('#billingAddress-postalCodeInput').fill('75002');
  await frame.locator('#billingAddress-localityInput').fill('Paris');
  if (shot) await page.screenshot({ path: shot, fullPage: true });
  await frame.getByRole('button', { name: 'Payer', exact: true }).click();
  await page.waitForURL(/\/achats\?paiement=/, { timeout: 60_000 });
}

test('achat réel en mode test : la page Stripe, puis le webhook crédite', async ({ page }) => {
  test.setTimeout(240_000);
  const p = await account(page);
  // Carte de test française de Stripe (la 4242 est américaine : refusée hors de France).
  await buyOnStripe(page, '4000002500000003', 'captures/stripe-checkout.png');
  await expect(page.getByTestId('purchase-return')).toContainText('100 Octets ont été ajoutés', {
    timeout: 30_000,
  });
  expect(await octetsOf(p.userId)).toBe(100);
  const { rows } = await pool.query(
    `select status, invoice_number is not null as invoice, receipt_url is not null as receipt,
            billing_country, card_country from payments where user_id = $1`,
    [p.userId],
  );
  expect(rows[0]).toMatchObject({
    status: 'paid',
    invoice: true,
    receipt: true,
    billing_country: 'FR',
  });
  await page.screenshot({ path: 'captures/stripe-achats.png', fullPage: true });

  // Remboursement depuis le dashboard : Stripe rembourse, le webhook retire les Octets.
  const admin = await account(page, 'admin');
  await staffSession(pool, page.context(), admin.userId);
  // Sur mobile, le dashboard masque les actions dangereuses (dont « Rembourser ») : ordinateur.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ADMIN_URL}paiements`);
  await page.getByRole('button', { name: 'Paiements', exact: true }).click();
  await page.getByLabel('Chercher un paiement').fill(p.username);
  await page.getByLabel('Raison du remboursement').fill('Test de bout en bout, mode test Stripe');
  await page.getByRole('button', { name: 'Rembourser' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect.poll(() => octetsOf(p.userId), { timeout: 45_000 }).toBe(0);
  const after = await pool.query(`select status from payments where user_id = $1`, [p.userId]);
  expect(after.rows[0]).toEqual({ status: 'refunded' });
});

test('carte étrangère (4242, États-Unis) : refusée, remboursée, aucun Octet', async ({ page }) => {
  test.skip(!!process.env.STRIPE_TEST_CARD_ANY_COUNTRY, 'exception de pays de carte active');
  test.setTimeout(180_000);
  const p = await account(page);
  await buyOnStripe(page, '4242424242424242');
  await expect
    .poll(
      async () =>
        (
          await pool.query<{ status: string; refunded_cents: number }>(
            `select status, refunded_cents from payments where user_id = $1`,
            [p.userId],
          )
        ).rows[0],
      { timeout: 60_000 },
    )
    .toEqual({ status: 'refused_country', refunded_cents: 99 });
  expect(await octetsOf(p.userId)).toBe(0);
});

test('contestation (carte 0259) : Octets retirés, compte bloqué', async ({ page }) => {
  // La carte de contestation de Stripe est américaine : exception de mode test nécessaire.
  test.skip(!process.env.STRIPE_TEST_CARD_ANY_COUNTRY, 'STRIPE_TEST_CARD_ANY_COUNTRY=1 nécessaire');
  test.setTimeout(180_000);
  const p = await account(page);
  await buyOnStripe(page, '4000000000000259');
  await expect
    .poll(
      async () =>
        (
          await pool.query<{ reason: string | null }>(
            `select payments_blocked_reason as reason from users where id = $1`,
            [p.userId],
          )
        ).rows[0]!.reason,
      { timeout: 90_000 },
    )
    .toBe('dispute');
  expect(await octetsOf(p.userId)).toBe(0);
});

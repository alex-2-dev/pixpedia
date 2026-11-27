import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Octets (chantier B4), sur l'API de dev : mois de naissance, lots, boutique d'objets fixes
 * (titre acheté), Mes achats avec reçu et facture. Le vrai paiement Stripe est testé à part
 * (B7, Stripe CLI). FEATURE_PAYMENTS ouvert le temps du fichier. Captures mobile et desktop.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
let flagBefore: boolean | null = null;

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
    // Paiements de test : supprimés d'abord (un vrai paiement survit au compte, sans lien).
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

async function register(page: Page) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.83.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    data: {
      username: `octets_${id}`,
      email: `octets_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  return userId;
}

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test(`Octets et Mes achats (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const userId = await register(page);
    await page.goto('/octets');
    await expect(page.getByTestId('octets-page')).toBeVisible();
    await expect(page.getByLabel(/Ton mois de naissance/)).toBeVisible();
    await page.screenshot({ path: `captures/octets-naissance-${vp.name}.png`, fullPage: true });
    await page.getByLabel(/Ton mois de naissance/).fill('1990-05');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    // Lots visibles ; « Acheter » attend la case de livraison immédiate.
    const buy = page.getByTestId('buy-octets-520');
    await expect(buy).toBeDisabled();
    await page.getByLabel(/renonce expressément/).check();
    await expect(buy).toBeEnabled();

    // Octets crédités (comme par le webhook) et un paiement passé, pour la boutique et l'historique.
    await pool.query(`update users set octets = 520 where id = $1`, [userId]);
    await pool.query(
      `insert into payments (user_id, bundle_code, cents, octets, status, withdrawal_waiver_at, paid_at,
         receipt_url, invoice_number, invoice_pdf)
       values ($1, 'octets-520', 499, 520, 'paid', now(), now(), 'https://pay.stripe.com/receipts/test',
         'PIX-0001', 'https://invoice.stripe.com/i/test/pdf')`,
      [userId],
    );
    await page.reload();
    await expect(page.getByTestId('octets-balance')).toHaveText('520');
    await page.screenshot({ path: `captures/octets-boutique-${vp.name}.png`, fullPage: true });
    await page.getByTestId('offer-titre-mecene').getByRole('button', { name: 'Prendre' }).click();
    await expect(page.getByTestId('octets-balance')).toHaveText('420');
    await expect(page.getByTestId('offer-titre-mecene')).toContainText('Déjà à toi');

    await page.goto('/achats');
    await expect(page.getByTestId('purchase-list')).toContainText('520 Octets');
    await expect(page.getByTestId('purchase-list')).toContainText('Facture n° PIX-0001');
    await page.screenshot({ path: `captures/achats-${vp.name}.png`, fullPage: true });
  });
}

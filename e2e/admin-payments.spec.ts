import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Dashboard → Paiements (chantier B5) sur l'API de dev : vue d'ensemble, liste, offres.
 * Le remboursement réel passe par Stripe (testé en B7 avec le Stripe CLI). Captures mobile et
 * desktop ; comptes supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) {
    // Paiements de test : supprimés d'abord (un vrai paiement survit au compte, sans lien).
    await pool.query(`delete from payments where user_id = any($1::int[])`, [created]);
    await pool.query(`delete from users where id = any($1::int[])`, [created]);
  }
  await pool.end();
});

test('Paiements : vue d’ensemble, paiements, offres (mobile et desktop)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const ids: number[] = [];
  for (const role of ['admin', 'player']) {
    const id = randomUUID().slice(0, 8);
    const res = await page.request.post('http://localhost:5186/api/auth/register', {
      headers: {
        'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.84.${Math.floor(Math.random() * 250)}`,
      },
      data: {
        username: `paie_${id}`,
        email: `paie_${id}@example.fr`,
        password: 'motdepasse-solide-42',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.ok()).toBe(true);
    const userId = (await res.json()).user.id as number;
    created.push(userId);
    ids.push(userId);
    await pool.query(`update users set role = $2 where id = $1`, [userId, role]);
  }
  const [admin, player] = ids as [number, number];
  await pool.query(
    `insert into payments (user_id, bundle_code, cents, octets, status, withdrawal_waiver_at, paid_at,
       invoice_number, billing_country, card_country)
     values ($1, 'octets-1080', 999, 1080, 'paid', now(), now(), 'PIX-E2E1', 'FR', 'FR')`,
    [player],
  );
  await pool.query(
    `update users set octets = -40, payments_blocked_at = now(), payments_blocked_reason = 'negative_balance' where id = $1`,
    [player],
  );
  await page.context().clearCookies();
  await staffSession(pool, ctx, admin);
  for (const vp of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    await page.goto(`${ADMIN_URL}paiements`);
    await expect(page.getByTestId('payments-overview')).toContainText('Comptes bloqués');
    await expect(page.getByTestId('payments-overview')).toContainText('Solde négatif');
    await page.screenshot({ path: `captures/admin-paiements-${vp.name}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Paiements', exact: true }).click();
    await page.getByLabel('Chercher un paiement').fill('PIX-E2E1');
    await expect(page.getByTestId('payments-list')).toContainText('1080');
    await page.screenshot({
      path: `captures/admin-paiements-liste-${vp.name}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Offres en Octets' }).click();
    await expect(page.getByTestId('payments-offers')).toContainText('titre-mecene');
  }
  await ctx.close();
});

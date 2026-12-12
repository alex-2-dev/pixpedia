import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Pixpedia+ (12/12), sur l'API de dev : page d'abonnement (avant, actif, résiliation en deux
 * clics), badge du profil, pack abonné dans « Tous les packs ». L'abonnement actif est posé en
 * base (comme après le webhook `invoice.paid`) ; le vrai paiement Stripe se teste à part.
 * Lots FEATURE_SUBSCRIPTION et FEATURE_SUBSCRIBER_PACK ouverts le temps du fichier.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
const FLAGS = ['FEATURE_SUBSCRIPTION', 'FEATURE_SUBSCRIBER_PACK', 'FEATURE_COMMUNITY'];
let before: { key: string; enabled: boolean }[] = [];

test.beforeAll(async () => {
  before = (
    await pool.query<{ key: string; enabled: boolean }>(
      `select key, enabled from feature_flags where key = any($1)`,
      [FLAGS],
    )
  ).rows;
  for (const key of FLAGS) {
    await pool.query(
      `insert into feature_flags (key, enabled) values ($1, true)
       on conflict (key) do update set enabled = true`,
      [key],
    );
  }
});
test.afterAll(async () => {
  if (created.length) {
    await pool.query(`delete from payments where user_id = any($1::int[])`, [created]);
    await pool.query(`delete from subscriptions where user_id = any($1::int[])`, [created]);
    await pool.query(`delete from users where id = any($1::int[])`, [created]);
  }
  await pool.query(`delete from feature_flags where key = any($1)`, [FLAGS]);
  for (const f of before) {
    await pool.query(`insert into feature_flags (key, enabled) values ($1, $2)`, [
      f.key,
      f.enabled,
    ]);
  }
  await pool.end();
});

async function register(page: Page) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.84.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    data: {
      username: `plus_${id}`,
      email: `plus_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  await pool.query(`update users set birth_month = '1990-05-01' where id = $1`, [userId]);
  return { userId, username: `plus_${id}` };
}

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test(`Pixpedia+ : souscription, actif, résiliation, badge (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const { userId, username } = await register(page);
    await page.goto('/abonnement');
    await expect(page.getByTestId('subscription-page')).toBeVisible();
    const cta = page.getByTestId('subscription-subscribe');
    await expect(cta).toBeDisabled();
    await page.getByLabel(/renonce expressément/).check();
    await expect(cta).toBeEnabled();
    await page.screenshot({ path: `captures/plus-offre-${vp.name}.png`, fullPage: true });

    // Abonnement actif, comme après le webhook de la première facture.
    await pool.query(
      `insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, status,
         paid_until, price_cents)
       values ($1, $2, $3, 'active', now() + interval '30 days', 499)`,
      [userId, `sub_e2e_${userId}`, `cus_e2e_${userId}`],
    );
    await page.reload();
    await expect(page.getByTestId('subscription-status')).toContainText('Actif');
    await page.screenshot({ path: `captures/plus-actif-${vp.name}.png`, fullPage: true });
    await page.getByTestId('subscription-cancel').click();
    await expect(page.getByRole('dialog')).toContainText('Tu gardes tous les avantages');
    await page.screenshot({ path: `captures/plus-resilier-${vp.name}.png` });
    await page.getByRole('button', { name: 'Annuler' }).click();

    await page.goto(`/joueur/${username}`);
    await expect(page.getByTestId('subscriber-badge')).toBeVisible();
    await page.screenshot({ path: `captures/plus-badge-${vp.name}.png` });
  });
}

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test(`pack VIP doré et carte Variante VIP (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const { userId } = await register(page);
    await pool.query(
      `insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, status,
         paid_until, price_cents)
       values ($1, $2, $3, 'active', now() + interval '30 days', 499)`,
      [userId, `sub_e2e_${userId}`, `cus_e2e_${userId}`],
    );
    // Pack VIP dans le stock de l'accueil.
    await page.goto('/');
    await page.getByTestId('quick-packs').click();
    const row = page.getByTestId('stock-subscriber');
    await expect(row.getByTestId('vip-pack')).toBeVisible();
    await page.screenshot({ path: `captures/vip-stock-${vp.name}.png` });

    // Écran d'ouverture : pack doré, avant la déchirure (rien n'est tiré à ce stade).
    await row.getByRole('button', { name: 'Ouvrir' }).click();
    await expect(page.getByTestId('vip-pack').first()).toBeVisible();
    await page.screenshot({ path: `captures/vip-ouverture-${vp.name}.png` });

    // Carte Variante VIP (comme après la révélation) : cadre or sur la fiche.
    const { rows } = await pool.query<{ id: number }>(
      `select c.id from cards c join games g on g.id = c.game_id
       where c.rarity = 'combo' and g.status = 'eligible' order by c.id limit 1`,
    );
    await pool.query(
      `insert into user_cards (user_id, card_id, quantity, is_bound, vip) values ($1, $2, 1, true, true)`,
      [userId, rows[0]!.id],
    );
    await page.goto(`/carte/${rows[0]!.id}`);
    await expect(page.getByText('VIP').first()).toBeVisible();
    await page.screenshot({ path: `captures/vip-carte-${vp.name}.png` });
  });
}

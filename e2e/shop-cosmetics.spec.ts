import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Objets en Octets (12/12), sur l'API de dev : boutique groupée par type avec aperçus, choix
 * dans l'éditeur de profil, cadre + fond + avatar animé sur le profil public, dos décoratif
 * sur la fiche d'une carte découverte, formulaire de création du dashboard. Objets posés en
 * base (comme après un achat) ; l'achat lui-même est testé en intégration. Comptes supprimés.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
const FLAGS = ['FEATURE_PAYMENTS', 'FEATURE_COMMUNITY'];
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
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.query(`delete from shop_offers where code like 'e2e-%'`);
  await pool.query(`delete from feature_flags where key = any($1)`, [FLAGS]);
  for (const f of before) {
    await pool.query(`insert into feature_flags (key, enabled) values ($1, $2)`, [
      f.key,
      f.enabled,
    ]);
  }
  await pool.end();
});

async function register(page: Page, prefix = 'objet') {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.85.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('http://localhost:5186/api/auth/register', {
    data: {
      username: `${prefix}_${id}`,
      email: `${prefix}_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  await pool.query(`update users set birth_month = '1990-05-01', octets = 1200 where id = $1`, [
    userId,
  ]);
  return { userId, username: `${prefix}_${id}` };
}

/** Objets « achetés » : cadre néon, fond aurore, avatar fantôme, dos minuit. */
async function grantLooks(userId: number) {
  for (const [ref, kind] of [
    ['shop:frame:neon', 'frame'],
    ['shop:frame:or', 'frame'],
    ['shop:background:aurore', 'background'],
    ['shop:background:circuit', 'background'],
    ['shop:avatar:fantome', 'avatar'],
    ['shop:cardBack:minuit', 'cardBack'],
  ]) {
    await pool.query(
      `insert into user_cosmetics (user_id, cosmetic_ref, kind) values ($1, $2, $3)`,
      [userId, ref, kind],
    );
  }
}

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test(`objets en Octets : boutique, éditeur, profil, dos de carte (${vp.name})`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    const { userId, username } = await register(page);
    await grantLooks(userId);

    // Boutique : rangée par type, aperçus, « Déjà à toi ».
    await page.goto('/octets');
    await expect(page.getByTestId('offer-cadre-neon')).toContainText('Déjà à toi');
    await expect(page.getByTestId('offer-dos-braise')).toContainText('Prendre');
    await expect(page.getByRole('heading', { name: 'Dos de carte' })).toBeVisible();
    await page.screenshot({ path: `captures/objets-boutique-${vp.name}.png`, fullPage: true });

    // Éditeur : choix du cadre, du fond, du dos et de l'avatar animé.
    await page.goto('/profil');
    await expect(page.getByTestId('profile-shop-looks')).toBeVisible();
    await page.getByTestId('avatar-shop:avatar:fantome').click();
    await page.getByTestId('look-shop:frame:neon').click();
    await page.getByTestId('look-shop:background:aurore').click();
    await page.getByTestId('look-shop:cardBack:minuit').click();
    await page.getByTestId('profile-shop-looks').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/objets-editeur-${vp.name}.png` });
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText(/enregistr/i).first()).toBeVisible();

    // Profil public : cadre néon animé, fond aurore, avatar animé.
    await page.goto(`/joueur/${username}`);
    const head = page.locator('.profile-head');
    await expect(head.locator('[data-frame="neon"]')).toBeVisible();
    await expect(head.locator('.shop-backdrop--aurora')).toBeVisible();
    await expect(head.locator('.px-avatar--animated')).toBeVisible();
    await page.screenshot({ path: `captures/objets-profil-${vp.name}.png`, fullPage: true });

    // Dos décoratif : sur la fiche d'une carte découverte au dos standard (Starter).
    const { rows } = await pool.query<{ id: number }>(
      `select c.id from cards c join games g on g.id = c.game_id
       where c.rarity = 'starter' and g.status = 'eligible' order by c.id limit 1`,
    );
    await pool.query(`insert into user_cards (user_id, card_id, quantity) values ($1, $2, 1)`, [
      userId,
      rows[0]!.id,
    ]);
    await page.goto(`/carte/${rows[0]!.id}`);
    await page.locator('.pxcard').first().click();
    await expect(page.locator('[data-back="decor"]')).toBeVisible();
    await expect(page.locator('[data-decor-back="minuit"]')).toBeVisible();
    await page.screenshot({ path: `captures/objets-dos-${vp.name}.png` });
  });
}

test('dashboard : nouvelle offre avec aperçu (mobile et desktop)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const { userId } = await register(page, 'offre');
  await pool.query(`update users set role = 'admin' where id = $1`, [userId]);
  await page.context().clearCookies();
  await staffSession(pool, ctx, userId);
  for (const vp of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    await page.goto(`${ADMIN_URL}paiements`);
    await page.getByRole('button', { name: 'Offres en Octets' }).click();
    await page.getByTestId('offer-new').click();
    await page.getByTestId('offer-kind').selectOption('card_back');
    await page.getByTestId('offer-ref').selectOption('braise');
    await page.getByTestId('offer-code').fill(`e2e-dos-${vp.name}`);
    await expect(page.locator('.offer-form-preview [data-decor-back="braise"]')).toBeVisible();
    await page.screenshot({ path: `captures/admin-offre-${vp.name}.png`, fullPage: true });
    await page.getByTestId('offer-save').click();
    await expect(page.getByTestId('payments-offers')).toContainText(`e2e-dos-${vp.name}`);
  }
  await ctx.close();
});

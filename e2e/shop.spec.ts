import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);

// Achat par 5 ou 10 (retour #13) : lot FEATURE_SHOP_MULTI ouvert le temps de ce fichier.
const setMulti = (enabled: boolean) =>
  pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_SHOP_MULTI', $1)
     on conflict (key) do update set enabled = excluded.enabled`,
    [enabled],
  );
test.beforeAll(async ({ request }) => {
  await setMulti(true);
  await expect
    .poll(async () => (await (await request.get('/api/flags')).json()).flags.FEATURE_SHOP_MULTI, {
      timeout: 15_000,
    })
    .toBe(true);
});
test.afterAll(async () => {
  await setMulti(false);
  await pool.end();
});

test('boutique en rotation (01/11) : 3 packs du jour remisés, 12 packs de la semaine', async ({
  page,
  request,
}) => {
  await pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_SHOP_ROTATION', true)
     on conflict (key) do update set enabled = true`,
  );
  try {
    await expect
      .poll(
        async () => (await (await request.get('/api/flags')).json()).flags.FEATURE_SHOP_ROTATION,
        { timeout: 15_000 },
      )
      .toBe(true);
    const id = randomUUID().slice(0, 8);
    const res = await page.request.post('/api/auth/register', {
      headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.77.1` },
      data: {
        username: `rot_${id}`,
        email: `rot_${id}@example.fr`,
        password: 'motdepasse-solide-42',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.ok()).toBe(true);
    for (const vp of [
      { name: 'desktop', width: 1280, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/boutique');
      const daily = page.locator('.shop-daily');
      await expect(daily.getByRole('heading', { name: /Packs du jour/ })).toBeVisible();
      await expect(daily.getByTestId('shop-deal')).toHaveCount(3);
      await expect(page.getByRole('heading', { name: /Packs de la semaine/ })).toBeVisible();
      await expect(page.locator('[data-testid^="shop-pack-"]')).toHaveCount(15);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `captures/shop-rotation-${vp.name}.png` });
    }
  } finally {
    await pool.query(
      `update feature_flags set enabled = false where key = 'FEATURE_SHOP_ROTATION'`,
    );
    // Cache des réglages de l'API (5 s) : la boutique classique pour le test suivant.
    await expect
      .poll(
        async () => (await (await request.get('/api/flags')).json()).flags.FEATURE_SHOP_ROTATION,
        { timeout: 15_000 },
      )
      .toBe(false);
  }
});

/** Boutique sur l'API de dev réelle (packs générés par `pnpm worker:shop`). */
test('boutique : rayons, À la une, recherche, filtre et prix', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.9.1` },
    data: {
      username: `shop_${id}`,
      email: `shop_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);

  await page.goto('/');
  await page.getByRole('link', { name: 'Voir la boutique' }).click();
  await expect(page).toHaveURL(/\/boutique$/);
  await expect(page.getByRole('heading', { name: 'À la une cette semaine' })).toBeVisible();
  for (const aisle of ['Époques', 'Genres', 'Thèmes', 'Plateformes', 'Franchises', 'Studios']) {
    await expect(page.getByRole('heading', { name: new RegExp(`^${aisle}`) })).toBeVisible();
  }
  // Éclats de bienvenue selon les réglages du moment (lot 2) : on lit le solde.
  await expect(page.getByTestId('shop-shards')).toHaveText(/^◆ \d+ éclats/);
  const shards = Number(
    (await page.getByTestId('shop-shards').textContent())!.match(/◆ (\d+)/)![1],
  );
  await page.screenshot({ path: 'captures/shop.png' });

  // Recherche sans accents : « pokemon » trouve la franchise Pokémon.
  await page.getByLabel('Chercher un pack (zelda, ps1, horreur…)').fill('pokemon');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('pokemon');
  const tile = page
    .locator('[data-testid^="shop-pack-"]')
    .filter({ hasText: /Pokémon/ })
    .first();
  await expect(tile).toBeVisible();
  // Achat possible seulement avec assez d'éclats.
  const buy = tile.getByRole('button', { name: /pour \d+ éclats/ });
  const unit = Number((await buy.getAttribute('aria-label'))!.match(/pour (\d+) éclats/)![1]);
  if (unit > shards) await expect(buy).toBeDisabled();
  else await expect(buy).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel('Chercher un pack (zelda, ps1, horreur…)')).toHaveValue('pokemon');
  await page.screenshot({ path: 'captures/shop-search.png' });

  // Nouveau joueur : il lui manque des cartes partout, le filtre ne retire rien.
  const before = await page.getByTestId('shop-count').textContent();
  await page.getByLabel('Packs où il me manque des cartes').click();
  await expect(page.getByTestId('shop-count')).toHaveText(before!);
  await expect.poll(() => new URL(page.url()).searchParams.get('missing')).toBe('1');

  // Retour #13 : ×1 / ×5 / ×10, prix total sur chaque pack.
  await page.getByTestId('shop-qty-10').click();
  await expect(page.getByTestId('shop-qty-10')).toHaveAttribute('aria-pressed', 'true');
  const many = tile.getByRole('button', {
    name: `Ouvrir 10 ${await tile
      .locator('.shop-pack-name')
      .textContent()
      .then((t) => `Pack ${t}`)} pour ${unit * 10} éclats`,
  });
  await expect(many).toContainText(`×10 · ◆ ${(unit * 10).toLocaleString('fr-FR')}`);
  if (unit * 10 > shards) await expect(many).toBeDisabled();
  await page.screenshot({ path: 'captures/shop-qty.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByTestId('shop-qty-5').click();
  await expect(page.getByTestId('shop-qty-5')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'captures/shop-qty-mobile.png' });
});

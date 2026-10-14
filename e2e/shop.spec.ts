import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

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
  await expect(page.getByTestId('shop-shards')).toHaveText('◆ 0 éclats');
  await page.screenshot({ path: 'captures/shop.png' });

  // Recherche sans accents : « pokemon » trouve la franchise Pokémon.
  await page.getByLabel('Chercher un pack (zelda, ps1, horreur…)').fill('pokemon');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('pokemon');
  const tile = page
    .locator('[data-testid^="shop-pack-"]')
    .filter({ hasText: /Pokémon/ })
    .first();
  await expect(tile).toBeVisible();
  // Petit set ciblé (franchise) : 150 éclats ; sans éclats, achat impossible.
  const buy = tile.getByRole('button', { name: /pour \d+ éclats/ });
  await expect(buy).toBeDisabled();
  await page.reload();
  await expect(page.getByLabel('Chercher un pack (zelda, ps1, horreur…)')).toHaveValue('pokemon');
  await page.screenshot({ path: 'captures/shop-search.png' });

  // Nouveau joueur : il lui manque des cartes partout, le filtre ne retire rien.
  const before = await page.getByTestId('shop-count').textContent();
  await page.getByLabel('Packs où il me manque des cartes').click();
  await expect(page.getByTestId('shop-count')).toHaveText(before!);
  await expect.poll(() => new URL(page.url()).searchParams.get('missing')).toBe('1');
});

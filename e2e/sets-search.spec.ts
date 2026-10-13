import { expect, test } from '@playwright/test';

/** Sets (API de dev réelle) : chercher un jeu → ouvrir son set → trier par rareté → rafraîchir. */
test('recherche de jeu dans les sets, tri par rareté conservé au rafraîchissement', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sets');
  await page.getByLabel('Dans quels sets est ce jeu ?').fill('zelda');
  const results = page.getByTestId('game-search');
  await expect(results.locator('li').first()).toContainText(/zelda/i);
  await expect.poll(() => new URL(page.url()).searchParams.get('game')).toBe('zelda');
  await page.screenshot({ path: 'captures/sets-search.png' });

  await results.locator('.chip-link').first().click();
  await expect(page).toHaveURL(/\/sets\/[a-z]+\/[^/?]+/);
  // Page du set chargée (la liste des sets a aussi des barres de progression).
  await expect(page.getByTestId('set-results')).toBeVisible();
  const total = await page
    .getByRole('progressbar')
    .first()
    .getAttribute('aria-valuemax')
    .catch(() => null);

  // Tri par rareté et recherche dans le set : dans l'URL, gardés au rafraîchissement.
  await page.getByRole('combobox', { name: 'Tri', exact: true }).selectOption('rarity');
  await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe('rarity');
  await page.getByLabel('Chercher une carte du set').fill('zelda');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('zelda');
  await expect(page.getByTestId('set-results')).toContainText('résultat');
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Tri', exact: true })).toHaveValue('rarity');
  await expect(page.getByLabel('Chercher une carte du set')).toHaveValue('zelda');
  if (total) {
    await expect(page.getByRole('progressbar').first()).toHaveAttribute('aria-valuemax', total);
  }
  await page.screenshot({ path: 'captures/set-detail-sorted.png' });

  // Retour à la liste des sets : la recherche de jeu est toujours là.
  await page.goBack();
  await expect(page.getByLabel('Dans quels sets est ce jeu ?')).toHaveValue('zelda');
});

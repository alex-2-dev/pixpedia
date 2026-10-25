import { expect, test } from '@playwright/test';

/** Pix ailleurs (25/10) : page 404 « Game Over », surprise d'une seconde aux grosses cartes. */
test('404 : Pix triste et retour à l’accueil ; surprise de Pix', async ({ page, context }) => {
  await context.addCookies([
    { name: 'pix_intro', value: '1', url: test.info().project.use.baseURL! },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/une-page-qui-n-existe-pas');
  const nf = page.getByTestId('not-found');
  await expect(nf).toContainText('Game Over');
  await expect(nf.locator('[data-mood="sad"]')).toBeVisible();
  await page.screenshot({ path: 'captures/pix-404-mobile.png' });
  await nf.getByRole('link').click();
  await expect(page).toHaveURL(/\/$/);
  // Surprise (déclenchée par la révélation d'un Boss final ou d'un HoF).
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('pix:peek', { detail: { mood: 'surprised', text: 'Whoa, quelle carte !' } }),
    ),
  );
  await expect(page.getByTestId('pix-peek')).toContainText('Whoa');
  await expect(page.getByTestId('pix-peek')).toHaveCount(0, { timeout: 3000 });
});

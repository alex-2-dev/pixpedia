import { expect, test } from '@playwright/test';

/** Pix (25/10) : toutes les expressions et tenues s'affichent sur /dev/pix (dev seulement). */
test('/dev/pix : expressions, tailles, tenues, bulle', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/dev/pix');
  await expect(page.getByTestId('dev-pix')).toBeVisible();
  for (const m of ['neutral', 'happy', 'surprised', 'sad', 'wink', 'thinking', 'proud']) {
    await expect(page.getByTestId(`dev-pix-${m}`).locator('.pix')).toHaveCount(6);
  }
  await page.getByLabel('Sans animation').check();
  await page.screenshot({ path: 'captures/dev-pix.png', fullPage: true });
  // Bulle : le texte s'écrit, un clic l'affiche en entier.
  await page.locator('.pix-bubble__text').click();
  await expect(page.locator('.pix-bubble__text')).toContainText('Salut, moi c’est Pix !');
});

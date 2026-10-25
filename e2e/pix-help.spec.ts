import { expect, test } from '@playwright/test';

/**
 * « Demande à Pix » (25/10) : bouton flottant, questions de la page, réponse à « c'est quoi
 * un hof » (synonyme), avis 👍, « Je ne sais pas encore… » sans réponse. Sans compte.
 */
test('Demande à Pix : réponse, avis, question sans réponse', async ({ page, context }) => {
  // Présentation déjà vue : on va droit à l'aide.
  await context.addCookies([
    { name: 'pix_intro', value: '1', url: test.info().project.use.baseURL! },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByTestId('pix-help-button').click();
  const panel = page.getByTestId('pix-help');
  await expect(panel).toBeVisible();
  await page.getByTestId('pix-help-input').fill('c’est quoi un hof');
  await page.getByTestId('pix-help-input').press('Enter');
  await expect(page.getByTestId('pix-help-answer')).toContainText('Les raretés');
  await expect(page.getByTestId('pix-help-answer')).toContainText('Hall of Fame');
  await page.getByTestId('pix-help-up').click();
  await expect(panel).toContainText('Merci');
  await page.screenshot({ path: 'captures/pix-help-mobile.png' });
  await page.getByTestId('pix-help-input').fill('recette de la pizza margherita');
  await page.getByTestId('pix-help-input').press('Enter');
  await expect(page.getByTestId('pix-help-unknown')).toContainText('Je ne sais pas encore');
  // Pas de défilement horizontal.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

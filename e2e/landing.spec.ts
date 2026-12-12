import { expect, test } from '@playwright/test';

/**
 * Page d'accueil de pixpedia.fr (12/12) : vraies cartes du catalogue, compte à rebours de la S1,
 * boutons vers play. et la bêta. En dev, servie sur /landing.html. Captures mobile et desktop.
 */
const stats = (openedAt: string) => ({ count: 42, tiers: [], openedAt });

for (const vp of [
  { name: 'mobile', width: 412, height: 915 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`page d’accueil (${vp.name})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const inFiveDays = new Date(Date.now() + 5 * 86_400_000).toISOString();
    await page.route('**/api/preregistration/stats', (r) => r.fulfill({ json: stats(inFiveDays) }));
    await page.goto('/landing.html');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Chaque carte est un vrai jeu vidéo.',
    );
    // Avant le lancement : pré-inscription sur play., connexion sur la bêta.
    await expect(
      page.getByRole('link', { name: 'Me pré-inscrire à la saison 1' }).first(),
    ).toHaveAttribute('href', 'https://play.pixpedia.fr/');
    await expect(page.getByRole('link', { name: 'Se connecter' }).first()).toHaveAttribute(
      'href',
      'https://beta.pixpedia.fr/connexion',
    );
    await expect(page.getByRole('timer')).toContainText('04');
    await expect(page.locator('.ladder__step')).toHaveCount(6);
    // Éventail ouvert et carte du milieu retournée.
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `captures/landing-${vp.name}.png` });
    await page.screenshot({ path: `captures/landing-${vp.name}-full.png`, fullPage: true });
  });
}

test('après le lancement : tout mène à play.', async ({ page }) => {
  await page.route('**/api/preregistration/stats', (r) =>
    r.fulfill({ json: stats(new Date(Date.now() - 60_000).toISOString()) }),
  );
  await page.goto('/landing.html');
  await expect(page.getByRole('link', { name: 'Jouer' }).first()).toHaveAttribute(
    'href',
    'https://play.pixpedia.fr/',
  );
  await expect(page.getByRole('link', { name: 'Se connecter' }).first()).toHaveAttribute(
    'href',
    'https://play.pixpedia.fr/connexion',
  );
  await expect(page.getByText('La saison 1 a commencé.')).toBeVisible();
});

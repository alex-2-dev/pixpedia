import { expect, test } from '@playwright/test';

/**
 * Écran de lancement de play.pixpedia.fr (12/12). Demande un front construit avec l'hôte de test
 * comme hôte « play » :
 *   VITE_PLAY_HOST=127.0.0.1 VITE_BETA_HOST=beta.test node_modules/.bin/vite --port 5199 (apps/web)
 *   E2E_LAUNCH_BASE=http://127.0.0.1:5199 pnpm test:e2e launch-gate
 */
const base = process.env.E2E_LAUNCH_BASE;
test.skip(!base, 'E2E_LAUNCH_BASE absent');

const stats = (openedAt: string | null) => ({
  count: 42,
  tiers: [{ count: 500, reward: 'badge', label: 'Badge des pionniers', reached: false }],
  openedAt,
});

test('compte à rebours et pré-inscription avant le lancement', async ({ page }, info) => {
  const inThreeDays = new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString();
  await page.route('**/api/preregistration/stats', (r) => r.fulfill({ json: stats(inThreeDays) }));
  await page.goto(`${base}/collection`);
  await expect(page.getByTestId('launch-page')).toBeVisible();
  await expect(page.getByRole('timer')).toContainText('03');
  await expect(page.getByTestId('prereg')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-ui-theme', 'console-wars');
  await page.screenshot({ path: `captures/launch-gate-${info.project.name}.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: `captures/launch-gate-desktop.png`, fullPage: true });
});

test('pages ouvertes avant le lancement, et le jeu une fois lancé', async ({ page }) => {
  let openedAt: string | null = new Date(Date.now() + 86_400_000).toISOString();
  await page.route('**/api/preregistration/stats', (r) => r.fulfill({ json: stats(openedAt) }));
  await page.goto(`${base}/cgu`);
  await expect(page.getByTestId('launch-page')).toHaveCount(0);
  openedAt = new Date(Date.now() - 60_000).toISOString();
  await page.goto(`${base}/`);
  await expect(page.getByTestId('launch-page')).toHaveCount(0);
});

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Installer l'appli et rejoindre le Discord (06/12) : panneau de l'accueil et lien du menu.
 * L'invite d'installation est simulée (un navigateur de test n'en reçoit pas). Comptes
 * supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1366, height: 900 },
] as const;

async function account(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.66.${Math.floor(Math.random() * 250)}`;
  const username = `appli_${id}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username,
      email: `${username}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  created.push((await res.json()).user.id as number);
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
}

for (const vp of VIEWPORTS) {
  test(`installer et Discord (${vp.name}) : accueil`, async ({ page, baseURL }) => {
    await page.setViewportSize(vp);
    await account(page, baseURL!);
    await page.goto('/');
    const panel = page.getByTestId('app-links');
    await expect(panel.getByTestId('join-discord')).toHaveAttribute(
      'href',
      'https://discord.gg/kHtBhd982v',
    );
    await expect(panel.getByTestId('join-discord')).toHaveAttribute('target', '_blank');
    // Pas d'invite du navigateur : pas de bouton.
    await expect(panel.getByTestId('install-app')).toHaveCount(0);
    // Invite simulée : le bouton apparaît et l'ouvre.
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt') as Event & Record<string, unknown>;
      (window as unknown as { __prompted: number }).__prompted = 0;
      e.prompt = async () => {
        (window as unknown as { __prompted: number }).__prompted++;
      };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    });
    await panel.getByTestId('install-app').scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await panel.screenshot({ path: `captures/app-links-${vp.name}.png` });
    await panel.getByTestId('install-app').click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted))
      .toBe(1);
    // Une invite ne sert qu'une fois.
    await expect(panel.getByTestId('install-app')).toHaveCount(0);
  });
}

test('installer sur iPhone : marche à suivre', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  const page = await ctx.newPage();
  await account(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('app-links').getByTestId('install-app').click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Installer Pixpedia' });
  await expect(dialog).toContainText('Sur l’écran d’accueil');
  await page.screenshot({ path: 'captures/app-links-ios.png' });
  await dialog.getByRole('button', { name: 'Compris' }).click();
  await expect(dialog).toHaveCount(0);
  await ctx.close();
});

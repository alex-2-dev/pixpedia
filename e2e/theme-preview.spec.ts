import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Aperçu du thème d'une saison partout (06/12) : le bouton du dashboard ouvre le jeu avec
 * `?apercu-theme=S1` ; un admin voit le thème de la S1 (CONSOLE WARS) sur toutes les pages,
 * avec un bandeau pour en sortir. Un joueur ne peut pas l'activer. Vraie API de dev, S1
 * importée depuis `seasons/S1-console-wars.json` ; comptes supprimés à la fin.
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
];

async function account(page: Page, baseURL: string, role: 'admin' | 'player') {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.72.${Math.floor(Math.random() * 250)}`;
  const username = `apth_${id}`;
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
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  if (role === 'admin') await pool.query(`update users set role = 'admin' where id = $1`, [userId]);
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
}

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.uiTheme);

test.beforeAll(async () => {
  const { rows } = await pool.query(`select theme_slug from seasons where code = 'S1'`);
  expect(rows, 'S1 CONSOLE WARS importée en dev').toEqual([{ theme_slug: 'console-wars' }]);
});

for (const vp of VIEWPORTS) {
  test(`aperçu du thème partout (${vp.name}) : admin, toutes les pages, sortie`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize(vp);
    await account(page, baseURL!, 'admin');
    await page.goto('/?apercu-theme=S1');
    await expect(page.getByTestId('theme-preview-banner')).toContainText('S1');
    await expect.poll(() => theme(page)).toBe('console-wars');
    // Le paramètre est retiré de l'adresse, l'aperçu suit la navigation.
    expect(page.url()).not.toContain('apercu-theme');
    for (const path of ['/codex', '/boutique', '/profil']) {
      await page.goto(path);
      await expect(page.getByTestId('theme-preview-banner')).toBeVisible();
      await expect.poll(() => theme(page)).toBe('console-wars');
    }
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink')),
      )
      .toBe('#0d0f1a');
    // Les cartes gardent la DA Pixpedia.
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/theme-preview-cw-${vp.name}.png` });
    await page.getByRole('button', { name: 'Quitter l’aperçu' }).click();
    await expect(page.getByTestId('theme-preview-banner')).toHaveCount(0);
    await expect.poll(() => theme(page)).not.toBe('console-wars');
    await page.reload();
    await expect(page.getByTestId('theme-preview-banner')).toHaveCount(0);
    await expect.poll(() => theme(page)).not.toBe('console-wars');
  });
}

test('aperçu du thème : refusé à un joueur', async ({ page, baseURL }) => {
  await account(page, baseURL!, 'player');
  await page.goto('/?apercu-theme=S1');
  await page.goto('/codex');
  await expect(page.getByTestId('theme-preview-banner')).toHaveCount(0);
  await expect.poll(() => theme(page)).not.toBe('console-wars');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('pixpedia:theme-preview')))
    .toBe(null);
});

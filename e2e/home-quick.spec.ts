import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Accueil : « Missions x/y » et « Packs ×N » en haut à droite, avec leurs menus flottants ;
 * « Packs » réunit tous les packs du compte (ici standard et combat) et les ouvre.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
// Missions : lot 2 (FEATURE_ECONOMY) ouvert le temps de ce fichier, comme economy.spec.ts.
const setEconomy = (enabled: boolean) =>
  pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_ECONOMY', $1)
     on conflict (key) do update set enabled = excluded.enabled`,
    [enabled],
  );
test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ request }) => {
  await setEconomy(true);
  await expect
    .poll(async () => (await (await request.get('/api/flags')).json()).flags.FEATURE_ECONOMY, {
      timeout: 15_000,
    })
    .toBe(true);
});
test.afterAll(async () => {
  await setEconomy(false);
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

async function player(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.71.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `quick_${id}`,
      email: `quick_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  return userId;
}

for (const vp of VIEWPORTS) {
  test(`accueil (${vp.name}) : missions et tous les packs`, async ({ page, baseURL }) => {
    await page.setViewportSize(vp);
    const userId = await player(page, baseURL!);
    await pool.query('update users set combat_packs = 2 where id = $1', [userId]);
    await page.goto('/');
    const quick = page.getByTestId('home-quick');
    await expect(quick.getByTestId('quick-missions')).toContainText(/\d+\/\d+/);
    await quick.getByTestId('quick-missions').click();
    await expect(page.getByTestId('quick-missions-menu')).toContainText('Missions');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/home-missions-${vp.name}.png` });
    // Échap ferme le menu.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-missions-menu')).toHaveCount(0);

    // Total : standard + combat (+ saison si une saison est en cours en dev).
    await expect(quick.getByTestId('quick-packs')).toContainText(/\d+/);
    await quick.getByTestId('quick-packs').click();
    const menu = page.getByTestId('quick-packs-menu');
    await expect(menu.getByTestId('stock-standard')).toContainText('×10');
    await expect(menu.getByTestId('stock-combat')).toContainText('×2');
    await page.screenshot({ path: `captures/home-packs-${vp.name}.png` });
    await menu.getByTestId('stock-combat').getByRole('button', { name: 'Ouvrir' }).click();
    await expect(page).toHaveURL(/\/ouverture/);
    await expect(page.locator('[data-pack="combat"]').first()).toBeVisible();
  });
}

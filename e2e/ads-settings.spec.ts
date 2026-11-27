import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Publicités (chantier C1.5) : mois de naissance déclaré une fois dans les Réglages (le joueur
 * majeur sort du mode « mineur » de /ads/config), lien CGV en pied de page. Capture mobile.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

test('mois de naissance dans les réglages, une seule fois', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.89.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    data: {
      username: `naiss_${id}`,
      email: `naiss_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  created.push((await res.json()).user.id as number);
  expect((await (await page.request.get('/api/ads/config')).json()).minor).toBe(true);

  await page.goto('/reglages');
  const box = page.getByTestId('birth-month-setting');
  await expect(box).toBeVisible();
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'captures/reglages-naissance-mobile.png' });
  await box.locator('input[type="month"]').fill('1995-06');
  await box.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(box).toContainText('Déclaré');
  expect((await (await page.request.get('/api/ads/config')).json()).minor).toBe(false);
  const again = await page.request.post('/api/me/birth-month', { data: { birthMonth: '2012-01' } });
  expect(again.ok()).toBe(false);

  await page.goto('/confidentialite');
  await expect(page.getByRole('heading', { name: 'Cookies et publicité' })).toBeVisible();
  await expect(page.locator('footer').getByRole('link', { name: 'CGV' })).toBeVisible();
});

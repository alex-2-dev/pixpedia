import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Profil sur mobile (retours de test B1) : pseudo sur une ligne, boutons en grille de 2, badges
 * avec leur nom (jamais une référence brute « S0:bronze:badge »), déconnexion en bas des
 * Paramètres avec confirmation. 375, 390 et 430 px. Compte supprimé à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

async function player(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 6);
  const ip = `10.${Math.floor(Math.random() * 250)}.72.${Math.floor(Math.random() * 250)}`;
  // Pseudo long (20 caractères), comme le pire cas.
  const username = `le_roi_du_pixel_${id.slice(0, 4)}`;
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
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  await pool.query(
    `insert into user_cosmetics (user_id, cosmetic_ref, kind) values
       ($1, 'S0:bronze:badge', 'badge'), ($1, 'S0:frame:10', 'frame'), ($1, 'S3:duel:legend:badge', 'badge')`,
    [userId],
  );
  return username;
}

for (const width of [375, 390, 430]) {
  test(`profil mobile ${width} px : pseudo, boutons, badges lisibles`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const username = await player(page, baseURL!);
    await page.goto(`/joueur/${username}`);
    const head = page.locator('.profile-head');
    await expect(head.locator('h1')).toHaveText(username);
    // Pseudo sur une seule ligne.
    const h1 = await head.locator('h1').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { h: r.height, line: parseFloat(getComputedStyle(el).lineHeight) || r.height };
    });
    expect(h1.h).toBeLessThan(h1.line * 1.6);
    // Boutons sous le pseudo, sans chevauchement, en 2 colonnes.
    const id = await head.locator('.profile-id').boundingBox();
    const buttons = head.locator('.profile-self .btn');
    const first = await buttons.first().boundingBox();
    expect(first!.y).toBeGreaterThanOrEqual(id!.y + id!.height - 1);
    const second = await buttons.nth(1).boundingBox();
    expect(Math.abs(second!.y - first!.y)).toBeLessThan(2);
    // Aucune référence brute du type xx:yy:zz à l'écran.
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/\b[\w-]+:[\w-]+:[\w-]+\b/);
    await expect(page.locator('.profile-badges')).toContainText('Badge Bronze du set S0');
    // Pas de défilement horizontal.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/profile-mobile-${width}.png` });
  });
}

test('déconnexion : en bas des Paramètres, avec confirmation', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await player(page, baseURL!);
  await page.goto('/reglages');
  await page.getByTestId('logout').click();
  await expect(page.getByRole('dialog')).toContainText('Se déconnecter ?');
  await page.getByRole('dialog').getByRole('button', { name: 'Se déconnecter' }).click();
  // Déconnecté : accueil ou page de connexion selon le navigateur ; la session est fermée.
  await expect(page).toHaveURL(/\/(connexion)?$/);
  expect((await page.request.get('/api/me')).status()).toBe(401);
});

import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * « Mon Pix » (25/10) : le joueur équipe une tenue gagnée (bandeau ninja, tutoriel fini) et
 * une expression, puis les retrouve sur son profil public et dans « Demande à Pix ».
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

test('Mon Pix : tenue et expression, sur le profil et dans l’aide', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ip = `10.${Math.floor(Math.random() * 250)}.76.${Math.floor(Math.random() * 250)}`;
  const username = `tenue_${randomUUID().slice(0, 6)}`;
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
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  // Bulles de Pix coupées pour ce test ; tutoriel du duel fini (bandeau ninja gagné).
  await page.request.patch('/api/me/preferences', {
    data: { pix: { introSeen: true, dayShown: '2999-01-01' } },
  });
  await pool.query(`update users set tutorial_duel_done_at = now() where id = $1`, [userId]);

  await page.goto('/moi/pix');
  await expect(page.getByTestId('my-pix')).toBeVisible();
  // Expression verrouillée : non cliquable.
  await expect(page.getByTestId('my-pix-mood-surprised')).toBeDisabled();
  await page.getByTestId('my-pix-item-ninja_band').click();
  await page.getByTestId('my-pix-mood-happy').click();
  await page.getByTestId('my-pix-save').click();
  await expect(page.getByTestId('my-pix')).toContainText('Ton Pix est enregistré');
  await page.screenshot({ path: 'captures/my-pix-mobile.png', fullPage: true });

  // Profil public : le Pix du joueur, content, avec son bandeau (rouge).
  await page.goto(`/joueur/${username}`);
  const pix = page.getByTestId('profile-pix').locator('.pix');
  await expect(pix).toHaveAttribute('data-mood', 'happy');
  await expect(pix.locator('path[fill="#E04848"]')).toHaveCount(1);
  // Aide : Pix porte la même tenue.
  await expect(page.getByTestId('pix-help-button').locator('path[fill="#E04848"]')).toHaveCount(1);
});

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Mot de passe oublié (26/10) : lien sur la page de connexion, demande, lien reçu (jeton posé
 * en base ici, le mail part en vrai en prod), nouveau mot de passe, connexion. Compte supprimé.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

test('mot de passe oublié : demande, nouveau mot de passe, connexion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ip = `10.${Math.floor(Math.random() * 250)}.77.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const username = `oubli_${randomUUID().slice(0, 6)}`;
  const email = `${username}@example.fr`;
  const res = await page.request.post('/api/auth/register', {
    data: {
      username,
      email,
      password: 'ancien-mot-de-passe',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  await page.context().clearCookies();
  await page
    .context()
    .addCookies([{ name: 'pix_intro', value: '1', url: test.info().project.use.baseURL! }]);

  await page.goto('/connexion');
  await page.getByTestId('forgot-password').click();
  await expect(page).toHaveURL(/mot-de-passe-oublie$/);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Recevoir le lien' }).click();
  await expect(page.getByTestId('forgot-sent')).toContainText(email);
  await page.screenshot({ path: 'captures/password-forgot-mobile.png' });

  // Lien du mail : jeton connu posé à côté de celui envoyé.
  const token = randomBytes(32).toString('base64url');
  await pool.query(
    `insert into password_resets (token_hash, user_id, email, expires_at) values ($1, $2, $3, now() + interval '1 hour')`,
    [createHash('sha256').update(token).digest('hex'), userId, email],
  );
  await page.goto(`/mot-de-passe-oublie/nouveau?jeton=${token}`);
  await page.getByLabel(/Nouveau mot de passe/).fill('nouveau-mot-de-passe');
  await page.getByLabel('Encore une fois').fill('autre-chose-du-tout');
  await page.getByRole('button', { name: 'Changer mon mot de passe' }).click();
  await expect(page.getByRole('alert')).toContainText('pas identiques');
  await page.getByLabel('Encore une fois').fill('nouveau-mot-de-passe');
  await page.getByRole('button', { name: 'Changer mon mot de passe' }).click();
  await expect(page.getByTestId('reset-done')).toBeVisible();
  await page.screenshot({ path: 'captures/password-reset-mobile.png' });
  await page.getByRole('link', { name: 'Me connecter' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mot de passe').fill('nouveau-mot-de-passe');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page).toHaveURL(/\/$/);
});

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

async function newPlayer(page: Page) {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.13.1` },
    data: {
      username: `beta_${id}`,
      email: `beta_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
}

test('inscription : CGU obligatoires, pages légales accessibles', async ({ page }) => {
  await page.goto('/inscription');
  await expect(page.getByLabel(/J’accepte les/)).toBeVisible();
  // En dev, inscription ouverte : pas de champ de code.
  await expect(page.getByLabel(/Code d’invitation/)).toHaveCount(0);
  for (const [path, title] of [
    ['/mentions-legales', 'Mentions légales'],
    ['/confidentialite', 'Politique de confidentialité'],
    ['/cgu', 'Conditions générales d’utilisation'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  }
  await expect(page.getByText('Alex 2 Dev')).toHaveCount(0);
  await page.goto('/mentions-legales');
  await expect(page.getByText(/Alex 2 Dev/)).toBeVisible();
  await page.screenshot({ path: 'captures/legal.png' });
});

test('bêta fermée : le lien d’invitation pré-remplit le code', async ({ page }) => {
  await page.route('**/api/auth/config', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"inviteOnly":true}' }),
  );
  await page.goto('/inscription?invitation=PIX-ABCD-EFGH');
  await expect(page.getByLabel(/Code d’invitation/)).toHaveValue('PIX-ABCD-EFGH');
  await page.screenshot({ path: 'captures/register-invite.png' });
});

test('donner son avis puis supprimer son compte', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await newPlayer(page);
  await page.goto('/codex');
  await page.getByTestId('feedback').click();
  const dialog = page.getByRole('dialog', { name: 'Donner mon avis' });
  await dialog.getByLabel('À propos de').selectOption('balance');
  await dialog.getByLabel('Ton message').fill('Trop de Starter dans les packs');
  await dialog.getByRole('button', { name: 'Envoyer' }).click();
  await expect(dialog.getByRole('status')).toContainText('Merci');
  await dialog.getByRole('button', { name: 'Fermer' }).click();

  await page.goto('/reglages');
  await page.getByRole('button', { name: 'Supprimer mon compte' }).click();
  await page.getByLabel('Mot de passe').fill('motdepasse-solide-42');
  const confirm = page.getByRole('button', { name: 'Supprimer définitivement' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel('Écris SUPPRIMER pour confirmer').fill('supprimer');
  await confirm.click();
  await expect(page).toHaveURL(/\/$/);
  expect((await page.request.get('/api/me')).status()).toBe(401);
});

test('back-office : invitations et équilibrage (compte admin de dev)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const login = await page.request.post('/api/auth/login', {
    data: { email: 'devmodo@example.fr', password: 'motdepasse-solide-42' },
  });
  test.skip(!login.ok(), 'compte admin de dev absent (pnpm worker:admin devmodo)');
  await staffSession(pool, page.context(), (await login.json()).user.id);
  await page.goto(`${ADMIN_URL}beta?onglet=invitations`);
  await page.getByLabel('Pour qui').fill('Testeur e2e');
  await page.getByRole('button', { name: 'Créer un code' }).click();
  // Codes en tableau (dashboard, partie B) : la ligne du nouveau code.
  await expect(page.getByRole('row', { name: /Testeur e2e/ }).first()).toBeVisible();
  await page.goto(`${ADMIN_URL}economie?onglet=equilibrage`);
  await expect(
    page.getByRole('heading', { name: 'Taux de drop par emplacement (%)' }),
  ).toBeVisible();
  const cell = page.getByLabel('Carte 1, Starter');
  // Taux en vigueur, quels qu'ils soient : un total différent de 100 % bloque l'enregistrement.
  const current = await cell.inputValue();
  await cell.fill(String(Number(current) - 5));
  await expect(page.getByRole('button', { name: 'Enregistrer les taux' })).toBeDisabled();
  await cell.fill(current);
  await expect(page.getByRole('button', { name: 'Enregistrer les taux' })).toBeEnabled();
  await page.screenshot({ path: 'captures/admin-stats.png', fullPage: true });
});

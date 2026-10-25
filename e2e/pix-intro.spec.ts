import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Pix présente le jeu (25/10) : première visite (4 bulles, une seule fois), premiers pas après
 * l'inscription (pack, classeur, saison), nouveauté du jour, rejouable depuis les Paramètres,
 * « Pix discret ». Comptes supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

async function player(page: Page, baseURL: string, pix: object) {
  const ip = `10.${Math.floor(Math.random() * 250)}.75.${Math.floor(Math.random() * 250)}`;
  const username = `pix_${randomUUID().slice(0, 6)}`;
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
  await page.request.patch('/api/me/preferences', { data: { pix } });
}

test('première visite : 4 bulles, Passer, plus jamais ensuite', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const intro = page.getByTestId('pix-intro');
  await expect(intro).toContainText('Salut, moi c’est Pix');
  await expect(page.getByTestId('pix-intro-signup')).toBeVisible();
  for (const text of ['complète tes sets', 'Affronte les autres', 'ton premier pack t’attend']) {
    await page.getByTestId('pix-next').click();
    await expect(intro).toContainText(text);
  }
  // Dernière bulle : « Créer mon compte » et « Passer » toujours là.
  await expect(page.getByTestId('pix-intro-signup')).toBeVisible();
  await page.screenshot({ path: 'captures/pix-intro.png' });
  await page.getByTestId('pix-skip').click();
  await expect(intro).toHaveCount(0);
  await page.reload();
  await expect(page.locator('main')).toBeVisible();
  await expect(intro).toHaveCount(0);
});

test('après l’inscription : premiers pas guidés, nouveauté du jour, rejouable', async ({
  page,
  baseURL,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await player(page, baseURL!, { introSeen: true, guide: 0 });
  await page.goto('/');
  await expect(page.getByTestId('pix-guide-pack')).toBeVisible();
  await expect(page.getByTestId('pix-spotlight-pack')).toBeVisible();
  await page.getByTestId('pix-next').click();
  await expect(page.getByTestId('pix-guide-codex')).toBeVisible();
  await expect(page.getByTestId('pix-spotlight-codex')).toBeVisible();
  await page.getByTestId('pix-skip').click();
  // Guide fini : la nouveauté du jour (mission découverte), une fois.
  await expect(page.getByTestId('pix-day')).toContainText('Jour 1');
  await page.getByTestId('pix-next').click();
  await expect(page.getByTestId('pix-day')).toHaveCount(0);

  // Paramètres → Revoir la présentation.
  await page.goto('/reglages');
  await page.getByTestId('pix-replay').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('pix-intro')).toContainText('Salut');
  await page.getByTestId('pix-skip').click();
  await expect(page.getByTestId('pix-intro')).toHaveCount(0);
});

test('Pix discret : aucune bulle', async ({ page, baseURL }) => {
  await player(page, baseURL!, { introSeen: true, guide: 0, discreet: true });
  await page.goto('/');
  await expect(page.getByTestId('home-pack')).toBeVisible();
  await expect(page.locator('.pix-bubble-wrap')).toHaveCount(0);
  // Seul le bouton d’aide reste.
  await expect(page.getByTestId('pix-help-button')).toBeVisible();
});

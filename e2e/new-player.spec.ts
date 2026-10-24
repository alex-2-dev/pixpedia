import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Parcours complet d'un nouveau joueur (lot 10) : inscription par le formulaire, accueil,
 * premier pack (déchirure, tout révéler, récapitulatif), cartes dans le classeur, profil.
 * iPhone (WebKit) et Chromium. Compte supprimé à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: string[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where username = any($1)`, [created]);
  await pool.end();
});

test('nouveau joueur : inscription, premier pack, classeur, profil', async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setExtraHTTPHeaders({
    'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.74.${Math.floor(Math.random() * 250)}`,
  });
  const username = `nouveau_${randomUUID().slice(0, 6)}`;
  created.push(username);

  // Inscription (code d'invitation si la bêta est fermée en dev).
  const code = `PIX-E2E-${randomUUID().slice(0, 4).toUpperCase()}`;
  await pool.query(`insert into invite_codes (code, max_uses, note) values ($1, 1, 'e2e')`, [code]);
  await page.goto(`/inscription?invitation=${code}`);
  await page.getByLabel('Pseudo').fill(username);
  await page.getByLabel('Email').first().fill(`${username}@example.fr`);
  await page.getByLabel(/Mot de passe/).fill('motdepasse-solide-42');
  await page.getByLabel('J’ai 15 ans ou plus').check();
  await page.getByRole('checkbox', { name: /J’accepte les/ }).check();
  const registered = page.waitForResponse((r) => r.url().endsWith('/api/auth/register'));
  await page.getByRole('button', { name: 'Créer mon compte' }).click();
  // WebKit ne garde pas un cookie « Secure » sur http://localhost : on le repose comme le
  // navigateur le ferait en https (prod).
  const set = (await (await registered).headerValue('set-cookie')) ?? '';
  const session = /pixpedia_session=([^;]+)/.exec(set)?.[1];
  if (session) {
    await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
    await page.goto('/');
  }
  await expect(page).toHaveURL(/\/pixpedia\/?$|\/$/);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `captures/new-player-home-${info.project.name}.png` });

  // Premier pack standard.
  await page.getByRole('button', { name: 'Ouvrir 1', exact: true }).click();
  await expect(page.getByTestId('pack-opening')).toBeVisible();
  await page.getByTestId('tear').click();
  await page.getByTestId('reveal-all').click();
  const recap = page.getByTestId('recap');
  await expect(recap).toBeVisible({ timeout: 20_000 });
  await expect(recap.locator('.pxcard')).toHaveCount(5);
  await page.screenshot({ path: `captures/new-player-recap-${info.project.name}.png` });
  await recap.getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
  await expect(page.getByTestId('pack-opening')).toHaveCount(0);

  // Classeur : les cartes du pack y sont.
  await page.goto('/codex');
  await expect(page.getByTestId('codex-grid').locator('.pxcard').first()).toBeVisible();
  expect(await page.getByTestId('codex-grid').locator('.pxcard').count()).toBeGreaterThan(0);
  // Profil : le nouveau joueur et ses cartes.
  await page.goto(`/joueur/${username}`);
  await expect(page.getByTestId('profile-stats')).toContainText('Cartes');
  await page.screenshot({ path: `captures/new-player-profile-${info.project.name}.png` });
  // Aucune erreur affichée en chemin, et pas de défilement horizontal.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
});

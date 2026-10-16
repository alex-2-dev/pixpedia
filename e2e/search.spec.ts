import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Recherche des listes (catalogue, classeur) : la saisie rapide ne perd ni lettre ni focus,
 * aucune navigation, la grille ne se vide jamais, le défilement ne saute pas.
 * Chromium (projet par défaut) et WebKit (`cards-webkit`).
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

/** Plus petit nombre de cartes vu dans la grille depuis l'appel (une fois la 1re page là). */
async function watchGrid(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const w = window as unknown as { minCards: number };
    w.minCards = Infinity;
    const tick = () => {
      const n = document.querySelectorAll(`${sel} > li`).length;
      w.minCards = Math.min(w.minCards, n);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, selector);
}

async function typeAndCheck(page: Page, grid: string, label: string) {
  // Aucun rechargement : un repère posé dans la page survit, et aucun « load » n'arrive.
  // (`framenavigated` se déclenche aussi pour une simple réécriture de l'URL sur place.)
  let loads = 0;
  page.on('load', () => loads++);
  let documentNavigations = 0;
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) documentNavigations++;
  });
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 42));
  const input = page.getByRole('searchbox', { name: label });
  await expect(page.locator(`${grid} > li`).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 120));
  await watchGrid(page, grid);
  await input.click();
  await input.pressSequentially('zelda breath', { delay: 30 });
  await expect(input).toHaveValue('zelda breath');
  await expect(input).toBeFocused();
  // Résultats arrivés : la barre de chargement s'éteint, la grille contient le jeu.
  await expect(page.locator('.load-bar.is-on')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator(grid)).toContainText(/zelda/i);
  expect(
    await page.evaluate(() => (window as unknown as { minCards: number }).minCards),
  ).toBeGreaterThan(0);
  // Aucun rechargement ni changement de page : l'URL est seulement réécrite sur place.
  expect(loads).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(42);
  expect(page.url()).toContain('zelda');
  expect(documentNavigations).toBeLessThanOrEqual(3);
  // Défilement stable tant que le terme ne change pas.
  const y = await page.evaluate(() => window.scrollY);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  // ✕ efface en gardant le focus.
  await page.getByRole('button', { name: 'Effacer la recherche' }).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
}

test('catalogue : saisie rapide sans perte ni rechargement', async ({ page }) => {
  await page.goto('/catalogue');
  await typeAndCheck(page, '.card-grid', 'Rechercher un jeu');
});

test('classeur : saisie rapide sans perte ni rechargement', async ({ page, baseURL }) => {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.46.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `cherche_${id}`,
      email: `cherche_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  // Session posée à la main : le cookie de dev est « Secure », refusé par WebKit sur http.
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound)
     select $1, c.id, 'normal', false from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known
     order by (g.name ilike '%zelda%') desc, c.id limit 40`,
    [userId],
  );
  await page.goto('/codex');
  await typeAndCheck(page, '[data-testid="codex-grid"]', 'Rechercher un jeu');
});

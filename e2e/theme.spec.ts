import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Thème de saison (retours de test A1) : une fois choisi, il ne change plus, sur toutes les
 * routes, les fenêtres et l'ouverture des packs (qui suit le thème, cartes exceptées). Vraie API
 * de dev ; compte supprimé à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const THEME = 'press-start';
const ROUTES = [
  '/',
  '/codex',
  '/classeur',
  '/albums',
  '/sets',
  '/catalogue',
  '/boutique',
  '/saison',
  '/combat',
  '/combat/deck/nouveau',
  '/echanges',
  '/communaute',
  '/amis',
  '/clan',
  '/evenements',
  '/succes',
  '/parrainage',
  '/profil',
  '/moi',
  '/reglages',
];

async function themedPlayer(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.71.${Math.floor(Math.random() * 250)}`;
  const username = `theme_${id}`;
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
  // Thème gardé d'une saison et choisi dans les réglages ; des doublons à transformer.
  await pool.query(
    `insert into user_ui_themes (user_id, theme_slug) values ($1, $2) on conflict do nothing`,
    [userId, THEME],
  );
  await pool.query(
    `update users set preferences = preferences || jsonb_build_object('theme', $2::text),
       created_at = now() - interval '30 days' where id = $1`,
    [userId, THEME],
  );
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, c.id, 'normal', false, 3 from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
       and c.rarity = 'starter'
     order by c.id limit 6`,
    [userId],
  );
}

const theme = (page: Page) => page.locator('html').getAttribute('data-ui-theme');

test('le thème choisi reste sur toutes les routes, fenêtres et ouvertures', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  await themedPlayer(page, baseURL!);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ui-theme', THEME);

  // Toute écriture du thème est notée, à chaque chargement de page : il ne doit jamais changer.
  await page.addInitScript(() => {
    const w = window as unknown as { themeChanges: string[] };
    w.themeChanges = [];
    new MutationObserver(() =>
      w.themeChanges.push(document.documentElement.dataset.uiTheme ?? '(aucun)'),
    ).observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-theme'] });
  });
  await page.reload();
  const changes = () =>
    page.evaluate(() => (window as unknown as { themeChanges?: string[] }).themeChanges ?? []);

  // Barre de défilement (retours B4) : curseur à l'accent du thème, rail en Pierre du thème.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarColor)).toBe(
    'rgb(57, 255, 106) rgb(11, 20, 13)',
  );

  for (const route of ROUTES) {
    // Navigation dans l'application (pas de rechargement) : comme un joueur.
    await page.evaluate((to) => {
      window.history.pushState({}, '', `${document.baseURI.replace(/\/$/, '')}${to}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, route);
    await page.waitForTimeout(400);
    expect(await theme(page), route).toBe(THEME);
  }

  // Doublons : « garder 1 exemplaire », fenêtre de confirmation, transformation.
  await page.goto('/codex/doublons');
  await page.getByRole('button', { name: /Garder 1 exemplaire/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await theme(page)).toBe(THEME);
  await page.getByRole('dialog').getByRole('button', { name: 'Transformer' }).click();
  await expect(page.getByRole('status')).toContainText('transformé');
  await page.waitForTimeout(800);
  expect(await theme(page)).toBe(THEME);

  // Ouverture d'un pack : l'écran suit le thème (fond du thème, pas l'encre d'origine).
  // Même écran d'ouverture que le jeu, avec un tirage de démonstration (page de contrôle en dev).
  await page.goto('/dev/animations');
  await page.getByTestId('open-1').click();
  const screen = page.locator('.op-screen');
  await expect(screen).toBeVisible();
  expect(await theme(page)).toBe(THEME);
  const bg = await screen.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe('rgb(5, 10, 6)');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/theme-opening.png' });

  // Retour sur l'onglet : le thème est relu sans jamais disparaître.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(800);
  expect(await theme(page)).toBe(THEME);
  expect((await changes()).filter((t) => t !== THEME)).toEqual([]);
});

test('pack de combat (retours B3) : l’ouverture suit le thème, éléments acier gardés', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await themedPlayer(page, baseURL!);
  // Le tutoriel gagné donne un pack de combat.
  await page.goto('/combat');
  await page.getByTestId('combat-tutorial').getByRole('button').click();
  const bubble = page.getByTestId('tuto-bubble');
  const end = page.getByTestId('duel-end');
  await expect(bubble).toBeVisible();
  for (let turn = 1; turn <= 10; turn++) {
    while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
    const free = page.getByTestId('my-hand').locator('button.duel-tile:not([disabled])');
    if (await free.count()) await free.first().click();
    await page.getByTestId('duel-submit').click();
    if (turn < 10) await expect(page.locator('.duel-bar')).toContainText(`Tour ${turn + 1}`);
  }
  await expect(end).toContainText('Tutoriel terminé');
  await end.getByRole('button', { name: 'Ouvrir' }).click();
  const screen = page.locator('.op-screen');
  await expect(screen).toBeVisible();
  expect(await theme(page)).toBe(THEME);
  expect(await screen.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(5, 10, 6)');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/theme-combat-opening.png' });
});

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Grilles de cartes sur mobile (retours B6) : 2 cartes par ligne sous 400 px, 3 de 400 à
 * 640 px, sans défilement horizontal (classeur, catalogue, deck). Compte supprimé à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

async function player(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.73.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `grille_${id}`,
      email: `grille_${id}@example.fr`,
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
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, c.id, 'normal', false, 1 from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
     order by c.id limit 12`,
    [userId],
  );
}

/** Nombre d'éléments sur la première ligne d'une grille. */
const perRow = (page: Page, items: string) =>
  page.locator(items).evaluateAll((els) => {
    const top = Math.round(els[0]!.getBoundingClientRect().top);
    return els.filter((e) => Math.abs(e.getBoundingClientRect().top - top) < 4).length;
  });

for (const [width, cols] of [
  [375, 2],
  [500, 3],
] as const) {
  test(`grilles à ${width} px : ${cols} cartes par ligne`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    await player(page, baseURL!);
    for (const [url, items] of [
      ['/codex', '[data-testid="codex-grid"] > li'],
      ['/catalogue', '.card-grid > li'],
      ['/combat/deck/nouveau', '[data-testid="deck-pool"] > li'],
    ] as const) {
      await page.goto(url);
      await expect(page.locator(items).nth(cols)).toBeVisible();
      expect(await perRow(page, items), url).toBe(cols);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        url,
      ).toBeLessThanOrEqual(width);
    }
    await page.goto('/codex');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/grid-codex-${width}.png` });
  });
}

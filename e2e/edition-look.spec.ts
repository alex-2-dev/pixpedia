import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * « Afficher comme » (fiche carte) : un joueur qui a tiré des éditions de Rainbow Six Siege
 * (Deluxe, Gold…) choisit celle à afficher ; nom et jaquette changent, sur la fiche et au classeur.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);

test.describe.configure({ mode: 'serial' });
test.afterAll(async () => {
  await pool.end();
});

async function register(page: Page) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.44.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `look_${id}`,
      email: `look_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()).user.id as number;
}

const coversLoaded = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator('.detail-card img')
        .evaluateAll((imgs) =>
          imgs.every(
            (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const vp of VIEWPORTS) {
  test(`afficher une carte comme une de ses éditions (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const userId = await register(page);
    const { rows } = await pool.query(`
      select c.id as card_id, array_agg(e.id order by e.first_release_date) as editions
      from games g join cards c on c.game_id = g.id
      join games e on e.edition_parent_id = g.id and e.edition_kind = 'version' and e.cover_image_id is not null
      where g.name = 'Rainbow Six Siege' group by c.id limit 1
    `);
    test.skip(!rows.length, 'Rainbow Six Siege sans éditions dans la base de dev');
    const { card_id: cardId, editions } = rows[0] as { card_id: number; editions: number[] };
    await pool.query(
      `insert into user_cards (user_id, card_id, finish, is_bound) values ($1, $2, 'normal', false)`,
      [userId, cardId],
    );
    for (const gameId of editions.slice(0, 3)) {
      await pool.query(
        `insert into user_edition_unlocks (user_id, card_id, game_id) values ($1, $2, $3)`,
        [userId, cardId, gameId],
      );
    }

    await page.goto(`/carte/${cardId}`);
    const select = page.getByTestId('look-select');
    await expect(select.locator('option')).toHaveCount(4);
    await expect(page.locator('h1')).toHaveText('Rainbow Six Siege');
    await coversLoaded(page);
    await page.screenshot({ path: `captures/edition-look-before-${vp.name}.png` });

    const option = select.locator('option').nth(2);
    const label = (await option.textContent())!;
    await select.selectOption({ index: 2 });
    await expect(page.locator('h1')).toHaveText(label.split(' · ')[0]!);
    await coversLoaded(page);
    await page.screenshot({ path: `captures/edition-look-after-${vp.name}.png` });

    // Le classeur affiche aussi l'édition choisie.
    await page.goto('/codex');
    await expect(
      page.getByRole('button', { name: new RegExp(label.split(' · ')[0]!) }),
    ).toBeVisible();
  });
}

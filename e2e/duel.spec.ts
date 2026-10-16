import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Duel jouable (lot 4b, FEATURE_DUEL ouvert en dev) : écran Combat, constructeur de deck, duel
 * contre un bot jusqu'à la fin, tutoriel guidé. Captures mobile et desktop. Les comptes créés
 * sont supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

async function player(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.61.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `duel_${id}`,
      email: `duel_${id}@example.fr`,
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
  // Collection : 2 exemplaires de 20 Starter et Bonus connus (deck de 15 cartes possible).
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, c.id, 'normal', false, 2 from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
       and c.rarity in ('starter', 'bonus') and g.cover_image_id is not null
     order by c.rarity desc, c.id limit 20`,
    [userId],
  );
  return userId;
}

for (const vp of VIEWPORTS) {
  test(`combat (${vp.name}) : deck, duel contre un bot, fin`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(vp);
    await player(page, baseURL!);
    await page.goto('/combat');
    await expect(page.getByTestId('combat-hub')).toBeVisible();
    await expect(page.getByTestId('combat-rank')).toContainText('Placement');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/combat-hub-${vp.name}.png`, fullPage: true });

    // Constructeur : 15 cartes choisies une à une, compteur et budget.
    await page.getByTestId('new-deck').click();
    const pool_ = page.getByTestId('deck-pool');
    await expect(pool_.locator('button.duel-tile').first()).toBeVisible();
    const tiles = pool_.locator('button.duel-tile');
    for (let i = 0; i < 15; i++) {
      await tiles.nth(Math.floor(i / 2) + 0).click();
    }
    await expect(page.getByTestId('deck-summary')).toContainText('15 / 15 cartes');
    await page.screenshot({ path: `captures/deck-builder-${vp.name}.png` });
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page).toHaveURL(/\/combat$/);

    // Entraînement contre un bot : pose, position, validation, résultat.
    const socket = page.waitForEvent('websocket');
    await page.getByRole('button', { name: 'Entraînement' }).click();
    await expect(page).toHaveURL(/\/combat\/duel\/\d+/);
    // Temps réel : l'écran ouvre le WebSocket du duel.
    expect((await socket).url()).toMatch(/\/api\/duels\/\d+\/ws$/);
    const hand = page.getByTestId('my-hand');
    await expect(hand.locator('button.duel-tile')).toHaveCount(4);
    await hand.locator('button.duel-tile:not([disabled])').first().click();
    await page.getByTestId('pos-attack').click();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/duel-choice-${vp.name}.png` });
    await page.getByTestId('duel-submit').click();
    await expect(page.getByTestId('duel-result')).toBeVisible();
    await expect(page.locator('.duel-bar')).toContainText('Tour 2');
    await page.screenshot({ path: `captures/duel-result-${vp.name}.png` });

    // Quelques tours de plus, puis abandon : écran de fin.
    for (let t = 0; t < 3; t++) {
      const free = hand.locator('button.duel-tile:not([disabled])');
      if (await free.count()) await free.first().click();
      const submit = page.getByTestId('duel-submit');
      if (await submit.isEnabled()) await submit.click();
      await page.waitForTimeout(300);
    }
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Abandonner' }).click();
    await expect(page.getByTestId('duel-end')).toContainText('Défaite');
    await page.screenshot({ path: `captures/duel-end-${vp.name}.png` });
  });

  test(`tutoriel (${vp.name}) : bulles, scénario, pack de combat`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(vp);
    await player(page, baseURL!);
    await page.goto('/combat');
    await page.getByTestId('combat-tutorial').getByRole('button').click();
    await expect(page).toHaveURL(/\/combat\/duel\/\d+/);
    const bubble = page.getByTestId('tuto-bubble');
    await expect(bubble).toContainText('Les stats');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/tutorial-${vp.name}.png` });
    for (let turn = 1; turn <= 10; turn++) {
      // Bulles du tour, puis le choix (le scénario est imposé par le serveur).
      while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
      const free = page.getByTestId('my-hand').locator('button.duel-tile:not([disabled])');
      if (await free.count()) await free.first().click();
      await page.getByTestId('duel-submit').click();
      if (turn < 10) await expect(page.locator('.duel-bar')).toContainText(`Tour ${turn + 1}`);
    }
    await expect(page.getByTestId('duel-end')).toContainText('Tutoriel terminé');
    await expect(page.getByTestId('duel-end')).toContainText('+1 pack de combat');
    await page.screenshot({ path: `captures/tutorial-end-${vp.name}.png` });
    // Le pack gagné s'ouvre avec son visuel de combat (rouge sang, épées croisées).
    await page.getByTestId('duel-end').getByRole('button', { name: 'Ouvrir' }).click();
    await expect(page).toHaveURL(/\/ouverture/);
    await expect(page.locator('[data-pack="combat"]').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/combat-pack-${vp.name}.png` });
  });
}

test('fiche : un Hall of Fame en Édition Combat se choisit dans « Exemplaire »', async ({
  page,
  baseURL,
}) => {
  const userId = await player(page, baseURL!);
  const { rows } = await pool.query(
    `select c.id from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and c.rarity = 'hof' and g.cover_image_id is not null
     order by c.id limit 1`,
  );
  const cardId = rows[0].id as number;
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, combat) values
       ($1, $2, 'normal', false, false), ($1, $2, 'normal', true, true)`,
    [userId, cardId],
  );
  await page.goto(`/carte/${cardId}`);
  const select = page.getByLabel('Exemplaire affiché');
  await expect(select.locator('option')).toHaveCount(2);
  await expect(select.locator('option').filter({ hasText: 'Combat' })).toHaveCount(1);
  // L'Édition Combat est choisie d'office, avec son effet sur la carte.
  await expect(select).toHaveValue(/\d+/);
  await expect(page.locator('.detail-card [data-overlay="combat"]')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/combat-hof-detail.png' });
  // Repasser sur l'exemplaire normal retire l'effet.
  await select.selectOption({ label: (await select.locator('option').first().textContent())! });
  await expect(page.locator('.detail-card [data-overlay="combat"]')).toHaveCount(0);
});

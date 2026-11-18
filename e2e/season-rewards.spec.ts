import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Récompenses de saison (lot 3b, FEATURE_SEASON_REWARDS ouvert en dev) : paliers, packs
 * collection, carte de saison numérotée, classement, thème d'interface PRESS START.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

async function player(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.49.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `recomp_${id}`,
      email: `recomp_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  return userId;
}

test('page Saison : paliers, packs collection, carte de saison, classement et thème', async ({
  page,
  baseURL,
}) => {
  const { rows: season } = await pool.query(
    `select id, code from seasons where status in ('scheduled', 'active') and starts_at <= now()`,
  );
  test.skip(!season.length, 'Pas de saison en cours en dev');
  const seasonId = season[0].id as number;
  const userId = await player(page, baseURL!);
  await page.request.get('/api/season');
  // Joueur avancé : 60 % du set (Bronze versé), participant n° 7, 2 packs collection.
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, season_id)
     select $1, card_id, 'normal', true, $2 from season_cards where season_id = $2 order by number limit 197`,
    [userId, seasonId],
  );
  await pool.query(
    `update user_seasons set packs_opened = 25, tier = 6, xp = 900, collection_packs = 2, participant_number = 7
     where user_id = $1 and season_id = $2`,
    [userId, seasonId],
  );
  await pool.query(
    `insert into season_tier_claims (user_id, season_id, tier) values ($1, $2, 'bronze') on conflict do nothing`,
    [userId, seasonId],
  );

  for (const vp of [
    { name: 'mobile', width: 390, height: 844 },
    { name: 'desktop', width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(vp);
    await page.goto('/saison');
    const rewards = page.getByTestId('season-rewards');
    await expect(rewards).toBeVisible();
    await expect(rewards.locator('[data-tier="bronze"]')).toContainText('OBTENU');
    await expect(page.getByTestId('collection-packs')).toContainText('2 À OUVRIR');
    await expect(page.getByTestId('season-card-number')).toHaveText('#0007');
    // Thème de la saison activé pour tout le monde pendant la saison.
    await expect(page.locator('html')).toHaveAttribute('data-ui-theme', 'press-start');
    await rewards.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/season-rewards-${vp.name}.png` });
    // Retour #19 : chaque nom de palier tombe sous son trait, sans chevauchement.
    const scale = page.getByTestId('season-tiers-scale');
    await scale.screenshot({ path: `captures/season-tiers-scale-${vp.name}.png` });
    const boxes = await scale
      .locator('span')
      .evaluateAll((els) =>
        els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]),
      );
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]![0]).toBeGreaterThan(boxes[i - 1]![1]);
    await page.getByTestId('season-event-card').click();
    await page.getByTestId('season-event-card').screenshot({
      path: `captures/season-card-back-${vp.name}.png`,
    });
  }

  // Le joueur revient au thème d'origine : plus d'attribut, même après rechargement.
  await page.goto('/reglages');
  await page.getByTestId('theme-picker').getByLabel('Pixpedia (d’origine)').check();
  await expect(page.locator('html')).not.toHaveAttribute('data-ui-theme', /.+/);
  await page.reload();
  await expect(page.getByTestId('theme-picker').getByLabel('Pixpedia (d’origine)')).toBeChecked();
  await expect(page.locator('html')).not.toHaveAttribute('data-ui-theme', /.+/);
});

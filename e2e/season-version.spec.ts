import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Version Saison d'une carte : depuis le récap d'un pack de saison, la fiche s'ouvre sur la
 * version Saison (rareté du set de la saison) ; « Classique » repasse à la rareté classique.
 * Demande une saison en cours dans la base de dev (`pnpm worker:season create S0 …`).
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

test('carte de saison : la fiche s’ouvre sur sa version Saison', async ({ page, baseURL }) => {
  const { rows: season } = await pool.query(
    `select s.id, s.code from seasons s where s.status in ('scheduled', 'active')
     and s.starts_at <= now() and (s.ends_at is null or s.ends_at > now())`,
  );
  test.skip(!season.length, 'Pas de saison en cours dans la base de dev');
  const { code } = season[0] as { id: number; code: string };
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.47.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `version_${id}`,
      email: `version_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });

  // Un pack de saison ouvert et révélé, puis le récap.
  const { rows: type } = await pool.query(`select id from pack_types where code = 'season'`);
  const opened = await page.request.post('/api/packs/open', {
    data: { packTypeId: type[0].id, idempotencyKey: randomUUID() },
  });
  expect(opened.ok()).toBe(true);
  const { openingId } = await opened.json();
  const revealed = await page.request.post(`/api/packs/openings/${openingId}/reveal-all`);
  const cards: { cardId: number; rarity: string; season: { code: string } | null }[] = (
    await revealed.json()
  ).cards;
  expect(cards.every((c) => c.season?.code === code)).toBe(true);
  // Ancienne adresse `?reprise=` : marche encore, puis l'adresse est nettoyée (05/12).
  await page.goto(`/ouverture?reprise=${openingId}&recap=1`);
  await expect(page.getByTestId('recap')).toBeVisible();
  await expect(page).toHaveURL(/\/ouverture$/);
  await page.getByTestId('recap-grid').locator('[role="button"]').first().click();

  // Fiche en version Saison, avec la rareté du set de la saison.
  await expect(page).toHaveURL(new RegExp(`/carte/\\d+\\?version=${code}`));
  const cardId = Number(/\/carte\/(\d+)/.exec(page.url())![1]);
  const drawn = cards.find((c) => c.cardId === cardId)!;
  await expect(page.getByTestId(`version-${code}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.detail-card .pxcard')).toHaveAttribute('data-rarity', drawn.rarity);
  await expect(page.locator('.detail-card [data-edition="season"]')).toHaveCount(1);
  // Retour depuis la fiche : on retrouve le récap, adresse toujours propre.
  await page.goBack();
  await expect(page.getByTestId('recap')).toBeVisible();
  await expect(page).toHaveURL(/\/ouverture$/);
  await page.getByTestId('recap-grid').locator('[role="button"]').first().click();
  await expect(page).toHaveURL(new RegExp(`/carte/${cardId}\\?version=${code}`));

  // Version classique : rareté de la série, sans le sceau de saison.
  const classic = await (await page.request.get(`/api/cards/${cardId}`)).json();
  await page.getByTestId('version-classic').click();
  await expect(page).toHaveURL(new RegExp(`/carte/${cardId}$`));
  await expect(page.locator('.detail-card .pxcard')).toHaveAttribute('data-rarity', classic.rarity);
  await expect(page.locator('.detail-card [data-edition="season"]')).toHaveCount(0);
  await page.screenshot({ path: 'captures/season-version-classic.png' });
  // Desktop : le choix de version reste au-dessus de la carte, dans sa colonne.
  await page.setViewportSize({ width: 1440, height: 900 });
  const sw = await page.locator('.version-switch').boundingBox();
  const cardBox = await page.locator('.detail-card .pxcard').first().boundingBox();
  expect(sw!.y + sw!.height).toBeLessThanOrEqual(cardBox!.y);
  expect(Math.abs(sw!.x + sw!.width / 2 - (cardBox!.x + cardBox!.width / 2))).toBeLessThan(40);
  await page.screenshot({ path: 'captures/season-version-desktop.png' });
});

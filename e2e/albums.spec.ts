import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Classeur (collection classique) et albums de saison séparés : une carte tirée en pack de
 * saison va dans l'album de sa saison, pas dans le classeur. Captures mobile et desktop.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const vp of VIEWPORTS) {
  test(`albums (${vp.name}) : carte de saison dans l’album, pas dans le classeur`, async ({
    page,
    baseURL,
  }) => {
    const { rows: season } = await pool.query(
      `select s.code from seasons s where s.status in ('active', 'transition')
       or (s.status = 'scheduled' and s.starts_at <= now())`,
    );
    test.skip(!season.length, 'Pas de saison en cours dans la base de dev');
    const { code } = season[0] as { code: string };
    await page.setViewportSize(vp);
    const id = randomUUID().slice(0, 8);
    const ip = `10.${Math.floor(Math.random() * 250)}.53.${Math.floor(Math.random() * 250)}`;
    const res = await page.request.post('/api/auth/register', {
      headers: { 'cf-connecting-ip': ip },
      data: {
        username: `album_${id}`,
        email: `album_${id}@example.fr`,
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

    const { rows: type } = await pool.query(`select id from pack_types where code = 'season'`);
    const opened = await page.request.post('/api/packs/open', {
      data: { packTypeId: type[0].id, idempotencyKey: randomUUID() },
    });
    expect(opened.ok()).toBe(true);
    const revealed = await page.request.post(
      `/api/packs/openings/${(await opened.json()).openingId}/reveal-all`,
    );
    const drawn = new Set((await revealed.json()).cards.map((c: { cardId: number }) => c.cardId));

    // Classeur : aucune carte de saison.
    await page.goto('/codex');
    await expect(page.getByRole('link', { name: 'Albums de saison' })).toBeVisible();
    await expect(page.getByText('Ton codex est vide')).toBeVisible();

    // Albums : la saison en cours, avec la progression.
    await page.getByRole('link', { name: 'Albums de saison' }).click();
    await expect(page).toHaveURL(/\/albums$/);
    const tile = page.getByTestId(`album-${code}`);
    await expect(tile).toContainText(`${drawn.size}`);
    await page.screenshot({ path: `captures/albums-${vp.name}.png` });

    await tile.click();
    await expect(page.getByTestId('album')).toContainText(`${drawn.size} /`);
    await expect(page.locator('[data-testid="album"] .pxcard').first()).toBeVisible();
    await page.screenshot({ path: `captures/album-${vp.name}.png` });
    // Une carte de l'album ouvre sa version Saison.
    await page.locator('[data-testid="album"] .card-cell .pxcard').first().click();
    await expect(page).toHaveURL(new RegExp(`version=${code}`));
  });
}

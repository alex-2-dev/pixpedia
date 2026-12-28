import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * « Tout ouvrir » puis « Tout révéler » sur plusieurs packs (05/12) : une requête groupée pour
 * ouvrir (`/packs/open-batch`) et une pour révéler (`/packs/openings/reveal-batch`), récap de
 * toutes les cartes, stock débité une fois par pack. Puis l'accueil stock vide : l'achat en
 * éclats dans la rangée des options. Mobile et desktop. Compte supprimé à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 900 },
]) {
  test(`tout ouvrir et tout révéler 3 packs (${vp.name})`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(vp);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const ip = `10.${Math.floor(Math.random() * 250)}.77.${Math.floor(Math.random() * 250)}`;
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
    const id = randomUUID().slice(0, 8);
    const code = `PIX-E2E-${randomUUID().slice(0, 4).toUpperCase()}`;
    await pool.query(`insert into invite_codes (code, max_uses, note) values ($1, 1, 'e2e')`, [
      code,
    ]);
    const res = await page.request.post('/api/auth/register', {
      data: {
        username: `lot_${id}`,
        email: `lot_${id}@example.fr`,
        password: 'motdepasse-solide-42',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
        inviteCode: code,
      },
    });
    expect(res.ok()).toBe(true);
    const userId = (await res.json()).user.id as number;
    created.push(userId);
    // WebKit ne garde pas un cookie « Secure » sur http://localhost : on le repose.
    const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')?.[1];
    if (session)
      await page
        .context()
        .addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
    await pool.query(`update users set packs_available = 3 where id = $1`, [userId]);

    await page.goto('/');
    const batch = page.waitForResponse((r) => r.url().endsWith('/api/packs/open-batch'));
    await page.getByRole('button', { name: 'Tout ouvrir (3)', exact: true }).click();
    expect((await batch).status()).toBe(200);
    await expect(page.getByTestId('pack-opening')).toBeVisible();
    await page.getByTestId('tear').click();
    const revealed = page.waitForResponse((r) =>
      r.url().endsWith('/api/packs/openings/reveal-batch'),
    );
    await page.getByTestId('reveal-all').click();
    expect((await revealed).status()).toBe(200);
    const recap = page.getByTestId('recap');
    await expect(recap).toBeVisible({ timeout: 20_000 });
    await expect(recap.locator('.pxcard')).toHaveCount(15);
    await page.screenshot({ path: `captures/ouvrir-plusieurs-recap-${vp.name}.png` });

    const { rows } = await pool.query<{ n: number; done: number; stock: number }>(
      `select count(*)::int n,
              count(*) filter (where revealed_count = jsonb_array_length(cards))::int done,
              (select packs_available from users where id = $1) stock
       from pack_openings where user_id = $1`,
      [userId],
    );
    expect(rows[0]).toEqual({ n: 3, done: 3, stock: 0 });
    const owned = await pool.query<{ n: number }>(
      `select sum(quantity)::int n from user_cards where user_id = $1`,
      [userId],
    );
    expect(owned.rows[0]!.n).toBe(15);

    // Accueil stock vide : l'achat en éclats est dans la rangée des options.
    await recap.getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
    await page.goto('/');
    const offers = page.getByTestId('pack-offers');
    await expect(offers.getByTestId('buy-standard')).toBeVisible();
    await offers.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/accueil-stock-vide-${vp.name}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      vp.width,
    );
  });
}

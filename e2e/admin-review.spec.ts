import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Dashboard → Modération → Revue Boss et plus (12/12) : « Tout OK sur cette page » valide les
 * cartes affichées puis charge les suivantes. Base de dev ; verdicts et compte effacés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
let adminId: number | null = null;
test.afterAll(async () => {
  if (adminId) {
    await pool.query(`delete from card_reviews where reviewed_by = $1`, [adminId]);
    await pool.query(`delete from moderation_log where admin_id = $1`, [adminId]).catch(() => {});
    await pool.query(`delete from users where id = $1`, [adminId]);
  }
  await pool.end();
});

test('revue : tout OK sur la page affichée', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const username = `revue_${randomUUID().slice(0, 8)}`;
  const res = await page.request.post('http://localhost:5186/api/auth/register', {
    headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.92.7` },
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
  adminId = (await res.json()).user.id as number;
  await pool.query(`update users set role = 'admin' where id = $1`, [adminId]);
  await page.context().clearCookies();
  await staffSession(pool, ctx, adminId);

  await page.goto(`${ADMIN_URL}moderation?onglet=revue`);
  const bulk = page.getByTestId('review-all-ok');
  await expect(bulk).toBeVisible();
  const shown = await page.locator('.admin-review-cell').count();
  expect(shown).toBeGreaterThan(0);
  await page.screenshot({ path: 'captures/admin-revue-tout-ok-desktop.png' });
  page.once('dialog', (d) => void d.accept());
  await bulk.click();
  await expect(bulk).toBeEnabled({ timeout: 60_000 });
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from card_reviews where reviewed_by = $1 and verdict = 'ok'`,
    [adminId],
  );
  expect(rows[0]!.n).toBe(shown);
  await ctx.close();
});

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Dashboard → Économie → Taux de drop (audit A3), sur l'API de dev réelle : un joueur ouvre
 * des packs (journalisés dans pack_draw_log), l'onglet compare l'observé à l'attendu.
 * Captures mobile et desktop. Comptes supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

async function account(page: Page, role: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.82.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('http://localhost:5186/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `taux_${id}`,
      email: `taux_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  await pool.query(`update users set role = $2 where id = $1`, [userId, role]);
  return { userId, ip };
}

test('taux de drop : observé contre attendu, mobile et desktop', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const player = await account(page, 'player');
  const { rows } = await pool.query<{ id: number }>(
    `select id from pack_types where code = 'standard'`,
  );
  for (let i = 0; i < 3; i++) {
    const res = await page.request.post('http://localhost:5186/api/packs/open', {
      headers: { 'cf-connecting-ip': player.ip },
      data: { packTypeId: rows[0]!.id, idempotencyKey: randomUUID() },
    });
    expect(res.ok(), await res.text()).toBe(true);
  }
  const logged = await pool.query<{ n: number }>(
    `select count(*)::int as n from pack_draw_log where user_id = $1`,
    [player.userId],
  );
  expect(logged.rows[0]!.n).toBe(3);

  const admin = await account(page, 'admin');
  await page.context().clearCookies();
  await staffSession(pool, ctx, admin.userId);
  for (const vp of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    await page.goto(`${ADMIN_URL}economie`);
    await page.getByRole('button', { name: 'Taux de drop', exact: true }).click();
    const table = page.getByTestId('drop-rates-table');
    await expect(table).toContainText('Classique');
    await page
      .getByRole('group', { name: 'Période' })
      .getByRole('button', { name: 'Tout' })
      .click();
    await expect(table).toContainText('Classique');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/admin-drop-rates-${vp.name}.png`, fullPage: true });
  }
  await ctx.close();
});

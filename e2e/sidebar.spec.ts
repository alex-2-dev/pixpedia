import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/** Menu latéral (01/11) : toutes les entrées (compte admin) tiennent sans barre de défilement. */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

for (const vp of [
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
]) {
  test(`menu latéral sans défilement (${vp.name})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const id = randomUUID().slice(0, 8);
    const res = await page.request.post('/api/auth/register', {
      headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.88.1` },
      data: {
        username: `menu_${id}`,
        email: `menu_${id}@example.fr`,
        password: 'motdepasse-solide-42',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.ok()).toBe(true);
    // Admin : toutes les entrées, lots fermés compris.
    await pool.query(`update users set role = 'admin' where username = $1`, [`menu_${id}`]);
    await page.goto('/codex');
    const nav = page.locator('.sb-nav');
    await expect(nav.getByRole('link', { name: 'Forge' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const m = await nav.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    await page.screenshot({ path: `captures/sidebar-${vp.name}.png` });
    expect(m.scroll).toBeLessThanOrEqual(m.client);
  });
}

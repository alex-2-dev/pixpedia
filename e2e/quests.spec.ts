import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Quêtes (retours D3, D4) : niveau de compte, quête finie à récupérer, quêtes Discord ; sur
 * mobile (390 px, sans défilement horizontal) et ordinateur. Compte supprimé à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

for (const [name, width, height] of [
  ['mobile', 390, 844],
  ['desktop', 1366, 768],
] as const) {
  test(`quêtes ${name} : niveau, récupérer une quête, onglet Discord`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height });
    const ip = `10.${Math.floor(Math.random() * 250)}.73.${Math.floor(Math.random() * 250)}`;
    const username = `quete_${randomUUID().slice(0, 6)}`;
    const res = await page.request.post('/api/auth/register', {
      headers: { 'cf-connecting-ip': ip },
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
    const userId = (await res.json()).user.id as number;
    created.push(userId);
    const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
    await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
    await pool.query(`update users set tutorial_duel_done_at = now() where id = $1`, [userId]);

    await page.goto('/quetes');
    await expect(page.getByTestId('account-level')).toContainText('Niveau 1');
    await page.getByTestId('quests-tab-game').click();
    await page.getByTestId('quest-claim-tutorial').click();
    await expect(page.getByRole('status')).toContainText('+100 XP de compte');
    await expect(page.getByTestId('account-level')).toContainText('Niveau 2');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/quests-${name}.png`, fullPage: true });
    await page.getByTestId('quests-tab-discord').click();
    await expect(page.getByTestId('quest-discord_link')).toBeVisible();
    // Une saison en cours : sa chaîne est le premier onglet.
    if (await page.getByTestId('quests-tab-season').count()) {
      await page.getByTestId('quests-tab-season').click();
      await expect(page.getByTestId('quests-season')).toContainText('Semaine 1');
      await page.screenshot({ path: `captures/quests-season-${name}.png`, fullPage: true });
    }
  });
}

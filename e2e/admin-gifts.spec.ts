import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Dashboard → Dons de cartes (12/12) sur l'API de dev : un admin donne une carte à un joueur
 * (aperçu puis confirmation), le don apparaît dans l'historique filtré « De l'équipe ».
 * Captures mobile et desktop ; comptes supprimés à la fin.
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

for (const vp of VIEWPORTS) {
  test(`dons de l’équipe (${vp.name}) : aperçu, don, historique`, async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await ctx.newPage();
    const names: string[] = [];
    const ids: number[] = [];
    for (const role of ['admin', 'player']) {
      const id = randomUUID().slice(0, 8);
      const username = `cadeau_${id}`;
      const res = await page.request.post('http://localhost:5186/api/auth/register', {
        headers: {
          'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.91.${Math.floor(Math.random() * 250)}`,
        },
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
      ids.push(userId);
      names.push(username);
      await pool.query(`update users set role = $2 where id = $1`, [userId, role]);
    }
    const [admin] = ids as [number, number];
    const player = names[1]!;
    // Une carte connue du catalogue de dev, cherchée par son numéro.
    const { rows } = await pool.query<{ id: number; name: string }>(
      `select c.id, g.name from cards c join games g on g.id = c.game_id
       where g.status = 'eligible' and g.is_known and c.rarity = 'boss' order by c.id limit 1`,
    );
    const card = rows[0]!;
    await page.context().clearCookies();
    await staffSession(pool, ctx, admin);

    await page.goto(`${ADMIN_URL}dons?onglet=donner`);
    await expect(page.getByTestId('gifts-give')).toBeVisible();
    if (vp.name === 'mobile') {
      // Sur mobile, le dashboard est en lecture seule : pas de bouton Donner, un message.
      await expect(page.getByText('depuis un écran plus large')).toBeVisible();
      await expect(page.getByTestId('gift-confirm')).toBeHidden();
      await page.screenshot({ path: `captures/admin-gifts-donner-${vp.name}.png`, fullPage: true });
      // Un don fait côté serveur, pour l'historique.
      await pool.query(
        `insert into gifts (from_user, to_user, admin_id, reason, bound)
         select null, id, $2, 'Test e2e : compensation', true from users where username = $1`,
        [player, admin],
      );
    } else {
      await page.getByTestId('gift-to').fill(player);
      await page.getByTestId('gift-card-search').fill(String(card.id));
      await page
        .getByRole('button', { name: `+ ${card.name}` })
        .first()
        .click();
      await page.getByTestId('gift-reason').fill('Test e2e : compensation');
      await page.getByRole('button', { name: 'Aperçu' }).click();
      await expect(page.getByTestId('gift-report')).toContainText('Aperçu');
      await expect(page.getByTestId('gift-report')).toContainText('1 joueur');
      await page.screenshot({ path: `captures/admin-gifts-donner-${vp.name}.png`, fullPage: true });
      await page.getByTestId('gift-confirm').click();
      await page.getByRole('dialog').getByRole('button', { name: 'Donner' }).click();
      await expect(page.getByTestId('gift-report')).toContainText('Fait');

      const { rows: got } = await pool.query<{ is_bound: boolean }>(
        `select uc.is_bound from user_cards uc join users u on u.id = uc.user_id
       where u.username = $1 and uc.card_id = $2`,
        [player, card.id],
      );
      expect(got).toEqual([{ is_bound: true }]);
    }

    await page.goto(`${ADMIN_URL}dons?onglet=historique`);
    await page.getByLabel('Origine').selectOption('team');
    await page.getByLabel('Pseudo').fill(player);
    await page.getByRole('button', { name: 'Filtrer' }).click();
    await expect(page.getByTestId('gifts-table')).toContainText('Test e2e : compensation');
    await page.screenshot({
      path: `captures/admin-gifts-historique-${vp.name}.png`,
      fullPage: true,
    });
    await ctx.close();
  });
}

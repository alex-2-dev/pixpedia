import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Traductions (lot 9) : barres d'avancement du back-office. Captures mobile et desktop.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  // Comptes d'abord (leurs cartes Arène sont rattachées aux événements), puis les événements.
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.query(
    `delete from user_cards where event_id in (select id from events where code like 'E2E%')`,
  );
  await pool.query(`delete from events where code like 'E2E%'`);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

/** Joueur de 30 jours avec 2 exemplaires de 4 cartes Combo connues (décalées de `offset`). */
async function player(page: Page, baseURL: string, offset: number) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.63.${Math.floor(Math.random() * 250)}`;
  const username = `trad_${id}`;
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
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  await pool.query(`update users set created_at = now() - interval '30 days' where id = $1`, [
    userId,
  ]);
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, id, 'normal', false, 2 from (
       select c.id from cards c join games g on g.id = c.game_id
       where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
         and g.cover_image_id is not null and c.rarity = 'combo'
       order by c.id offset $2 limit 4) x`,
    [userId, offset],
  );
  return username;
}

for (const vp of VIEWPORTS) {
  test(`traductions (${vp.name}) : barres d’avancement`, async ({ page, baseURL }) => {
    await page.setViewportSize(vp);
    const me = await player(page, baseURL!, 0);
    const { rows } = await pool.query<{ id: number }>(
      `update users set role = 'admin' where username = $1 returning id`,
      [me],
    );
    await staffSession(pool, page.context(), rows[0]!.id);
    await page.goto(`${ADMIN_URL}catalogue?onglet=traductions`);
    await expect(page.getByTestId('bar-known')).toContainText('Cette nuit');
    await expect(page.getByTestId('bar-all')).toContainText('Le reste du catalogue');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/translations-${vp.name}.png` });
  });
}

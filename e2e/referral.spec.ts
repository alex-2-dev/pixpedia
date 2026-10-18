import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Parrainage (lot 8, FEATURE_REFERRAL ouvert en dev) : lien, inscription avec le code, pack de
 * bienvenue, page Parrainage. Captures mobile et desktop. Comptes supprimés à la fin.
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
  const username = `parr_${id}`;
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
  test(`parrainage (${vp.name}) : lien, inscription, pack de bienvenue, page`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    await player(a, baseURL!, 0);
    await a.goto('/parrainage');
    const code = (await a.getByTestId('referral-code').textContent())!.trim();
    expect(code).toMatch(/^[A-Z2-9]{8}$/);

    // Le filleul arrive par le lien : le code est déjà rempli.
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    await b.setExtraHTTPHeaders({
      'cf-connecting-ip': `10.77.${Math.floor(Math.random() * 250)}.9`,
    });
    await b.goto(`/inscription?parrain=${code}`);
    await expect(b.getByTestId('register-referral')).toHaveValue(code);
    const id = randomUUID().slice(0, 8);
    await b.getByLabel('Pseudo').fill(`fil_${id}`);
    await b.getByLabel('Email').fill(`fil_${id}@example.fr`);
    await b.getByLabel('Mot de passe').fill('motdepasse-solide-42');
    for (const box of await b.locator('input[type=checkbox]').all()) await box.check();
    await b.screenshot({ path: `captures/referral-register-${vp.name}.png`, fullPage: true });
    const registered = b.waitForResponse((r) => r.url().endsWith('/api/auth/register'));
    await b.getByRole('button', { name: /Créer/ }).click();
    // WebKit refuse le cookie « Secure » du dev sur http://localhost : on le pose à la main.
    const cookie = (await (await registered).headerValue('set-cookie')) ?? '';
    const session = /pixpedia_session=([^;]+)/.exec(cookie)?.[1];
    if (session)
      await ctxB.addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
    await b.goto('/');
    await expect(b).toHaveURL(new RegExp(`${baseURL!.replace(/\/$/, '')}/?$`));
    const { rows } = await pool.query(`select id from users where username = $1`, [`fil_${id}`]);
    created.push(rows[0].id);
    await b.getByTestId('quick-packs').click();
    await expect(b.getByTestId('stock-welcome')).toBeVisible();

    await a.reload();
    await expect(a.getByTestId('referees')).toContainText(`fil_${id}`);
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/referral-${vp.name}.png`, fullPage: true });
    await ctxA.close();
    await ctxB.close();
  });
}

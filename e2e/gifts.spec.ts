import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Bourse d'échange (FEATURE_GIFTS, 06/12) : Alice cherche une carte que Bruno garde pour
 * l'échange, Bruno cherche une carte qu'Alice a en double. La bourse les met en face ; « Proposer
 * un échange » ouvre la proposition déjà remplie. Drapeau ouvert le temps du test, comptes
 * supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
let flagBefore: boolean | null = null;
test.beforeAll(async () => {
  const { rows } = await pool.query(
    `select enabled from feature_flags where key = 'FEATURE_GIFTS'`,
  );
  flagBefore = rows[0]?.enabled ?? null;
  await pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_GIFTS', true)
     on conflict (key) do update set enabled = true`,
  );
});
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  if (flagBefore === null)
    await pool.query(`delete from feature_flags where key = 'FEATURE_GIFTS'`);
  else
    await pool.query(`update feature_flags set enabled = $1 where key = 'FEATURE_GIFTS'`, [
      flagBefore,
    ]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

/** Joueur de 30 jours avec 2 exemplaires de 4 cartes Combo connues (décalées de `offset`). */
async function player(page: Page, baseURL: string, offset: number) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.65.${Math.floor(Math.random() * 250)}`;
  const username = `don_${id}`;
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
  test(`don (${vp.name}) : depuis le profil, reçu tout de suite`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 50);
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 60);
    const total = async (u: string) =>
      (
        await pool.query(
          `select coalesce(sum(quantity), 0)::int as n from user_cards uc join users u on u.id = uc.user_id where u.username = $1`,
          [u],
        )
      ).rows[0].n as number;
    const before = await total(bruno);

    // Drapeaux gardés 5 s en cache par l'API : attendre qu'il soit vu ouvert.
    await expect
      .poll(async () => (await (await a.request.get('/api/flags')).json()).flags.FEATURE_GIFTS, {
        timeout: 15_000,
      })
      .toBe(true);
    await a.goto(`/joueur/${bruno}`);
    await a.getByTestId('profile-gift').click();
    await expect(a.getByTestId('gift-new')).toBeVisible();
    await a.getByTestId('gift-mine').locator('.pxcard').first().click();
    await expect(a.getByTestId('gift-summary').locator('.pxcard')).toHaveCount(1);
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/gift-new-${vp.name}.png`, fullPage: true });
    await a.getByTestId('gift-submit').click();
    await a.getByRole('button', { name: 'Offrir', exact: true }).click();
    await expect(a).toHaveURL(/\/echanges#dons$/);
    await expect(a.getByTestId('gifts-history')).toContainText(`Offert à ${bruno}`);
    expect(await total(bruno)).toBe(before + 1);

    await b.goto('/echanges');
    await expect(b.getByTestId('gifts-history')).toContainText(`Reçu de ${alice}`);
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/gifts-${vp.name}.png`, fullPage: true });
    await ctxA.close();
    await ctxB.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`don (${vp.name}) : depuis la fiche d’une carte, par pseudo`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    await player(a, baseURL!, 70);
    const ctxB = await browser.newContext({ viewport: vp });
    const bruno = await player(await ctxB.newPage(), baseURL!, 80);
    await expect
      .poll(async () => (await (await a.request.get('/api/flags')).json()).flags.FEATURE_GIFTS, {
        timeout: 15_000,
      })
      .toBe(true);
    // Une carte en double d'Alice : la fiche propose « Offrir un exemplaire ».
    const { rows } = await pool.query<{ card_id: number }>(
      `select uc.card_id from user_cards uc join users u on u.id = uc.user_id
       where u.username = (select username from users where id = $1) order by uc.card_id limit 1`,
      [created[created.length - 2]],
    );
    await a.goto(`/carte/${rows[0]!.card_id}`);
    await a.getByTestId('gift-from-card').click();
    await expect(a.getByTestId('gift-new')).toBeVisible();
    // Exemplaire déjà choisi ; il ne reste qu'à taper le pseudo.
    await expect(a.getByTestId('gift-summary').locator('.pxcard')).toHaveCount(1);
    await expect(a.getByTestId('gift-submit')).toBeDisabled();
    await a.getByTestId('gift-username').locator('input').fill(bruno);
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/gift-from-card-${vp.name}.png`, fullPage: true });
    await a.getByTestId('gift-submit').click();
    await a.getByRole('button', { name: 'Offrir', exact: true }).click();
    await expect(a).toHaveURL(/\/echanges#dons$/);
    await expect(a.getByTestId('gifts-history')).toContainText(`Offert à ${bruno}`);
    await ctxA.close();
    await ctxB.close();
  });
}

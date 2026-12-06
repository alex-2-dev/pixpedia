import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Bourse d'échange (FEATURE_TRADE_BOARD, 06/12) : Alice cherche une carte que Bruno garde pour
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
    `select enabled from feature_flags where key = 'FEATURE_TRADE_BOARD'`,
  );
  flagBefore = rows[0]?.enabled ?? null;
  await pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_TRADE_BOARD', true)
     on conflict (key) do update set enabled = true`,
  );
});
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  if (flagBefore === null)
    await pool.query(`delete from feature_flags where key = 'FEATURE_TRADE_BOARD'`);
  else
    await pool.query(`update feature_flags set enabled = $1 where key = 'FEATURE_TRADE_BOARD'`, [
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
  const ip = `10.${Math.floor(Math.random() * 250)}.64.${Math.floor(Math.random() * 250)}`;
  const username = `bourse_${id}`;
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

const idOf = async (username: string) =>
  (await pool.query(`select id from users where username = $1`, [username])).rows[0].id as number;
/** Carte n° `n` (dans l'ordre) de la collection du joueur. */
const nthCard = async (userId: number, n: number) =>
  (
    await pool.query(
      `select card_id from user_cards where user_id = $1 order by card_id offset $2 limit 1`,
      [userId, n],
    )
  ).rows[0].card_id as number;

for (const vp of VIEWPORTS) {
  test(`bourse (${vp.name}) : correspondance, proposition préremplie`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 30);
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 40);
    const [aId, bId] = [await idOf(alice), await idOf(bruno)];
    const wanted = await nthCard(bId, 0);
    const asked = await nthCard(aId, 0);
    await pool.query(`insert into wishlist (user_id, card_id) values ($1, $2), ($3, $4)`, [
      aId,
      wanted,
      bId,
      asked,
    ]);
    await pool.query(`update user_cards set for_trade = 1 where user_id = $1 and card_id = $2`, [
      bId,
      wanted,
    ]);

    // Drapeaux gardés 5 s en cache par l'API : attendre qu'il soit vu ouvert.
    await expect
      .poll(
        async () => (await (await a.request.get('/api/flags')).json()).flags.FEATURE_TRADE_BOARD,
        {
          timeout: 15_000,
        },
      )
      .toBe(true);
    await a.goto('/bourse');
    const match = a.getByTestId(`board-match-${bruno}`);
    await expect(match).toContainText('Échange possible');
    await expect(match.locator('.pxcard')).toHaveCount(2);
    await expect(a.getByTestId('board-offers')).toBeVisible();
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/trade-board-${vp.name}.png`, fullPage: true });
    await match.getByTestId('board-propose').click();
    await expect(a.getByTestId('trade-new')).toBeVisible();
    await expect(a.getByTestId('trade-summary').locator('.pxcard')).toHaveCount(2);
    await a.getByTestId('trade-submit').click();
    await expect(a).toHaveURL(/\/echanges$/);
    await expect(a.getByTestId('trades-outgoing').locator('li.trade')).toHaveCount(1);
    await ctxA.close();
    await ctxB.close();
  });
}

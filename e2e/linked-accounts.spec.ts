import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Comptes liés (§25.3.1, OAuth simulé `OAUTH_FAKE=1` en dev) : deux comptes liés au même
 * Discord, passage de l'un à l'autre avec le sélecteur, échanges de doublons seulement,
 * pronostic recopié. Captures mobile et desktop. Comptes supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
const discordIds: string[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  if (discordIds.length) {
    await pool.query(`delete from discord_accounts where discord_id = any($1)`, [discordIds]);
  }
  await pool.query(`delete from events where code like 'E2EL%'`);
  await pool.end();
});
test.beforeAll(async () => {
  await pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_LINKED_ACCOUNTS', true),
       ('FEATURE_COMMUNITY', true), ('FEATURE_TRADES', true), ('FEATURE_EVENTS', true)
     on conflict (key) do update set enabled = true`,
  );
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

/**
 * Inscrit un joueur dans ce navigateur (sa session remplace la précédente). Compte de 60 jours
 * avec 2 exemplaires d'une carte Combo et 1 d'une autre.
 */
async function register(ctx: BrowserContext, page: Page, baseURL: string, prefix = 'lie') {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.71.${Math.floor(Math.random() * 250)}`;
  const username = `${prefix}_${id}`;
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
  // Cookie posé à la main (le cookie Secure n'est pas gardé par WebKit sur http://localhost).
  await ctx.addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await pool.query(`update users set created_at = now() - interval '60 days' where id = $1`, [
    userId,
  ]);
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, id, 'normal', false, case when row_number() over (order by id) = 1 then 2 else 1 end
     from (
       select c.id from cards c join games g on g.id = c.game_id
       where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
         and c.rarity = 'combo'
       order by c.id offset $2 limit 2) x`,
    [userId, Math.floor(Math.random() * 50)],
  );
  return { id: userId, username };
}

/**
 * « Lier mon Discord » puis l'autorisation simulée. Le départ passe par une requête : le
 * cookie d'état (Secure) est reposé à la main pour WebKit sur http://localhost.
 */
async function linkDiscord(ctx: BrowserContext, page: Page, baseURL: string, discordId: string) {
  await page.goto('/moi/comptes-lies');
  const href = await page.getByTestId('link-discord').getAttribute('href');
  const start = await page.request.get(href!, { maxRedirects: 0 });
  const state = /pixpedia_oauth_state=([^;]+)/.exec(start.headers()['set-cookie'] ?? '')![1]!;
  await ctx.addCookies([{ name: 'pixpedia_oauth_state', value: state, url: baseURL }]);
  await page.goto(start.headers().location!);
  await page.locator('input[name="id"]').fill(discordId);
  await page.locator('input[name="username"]').fill(`dc_${discordId.slice(-4)}`);
  await page.getByRole('button', { name: 'Autoriser' }).click();
  await expect(page).toHaveURL(/\/moi\/comptes-lies\?liaison=discord/);
}

/**
 * WebKit ne garde pas les cookies `Secure` sur http://localhost : la nouvelle session
 * (changement de compte) est reposée à la main, sans l'attribut. Sans effet ailleurs.
 */
async function insecureCookies(ctx: BrowserContext, baseURL: string) {
  await ctx.route('**/api/me/switch', async (route) => {
    const res = await route.fetch();
    const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')?.[1];
    if (session) {
      await ctx.addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
    }
    await route.fulfill({ response: res });
  });
}

for (const vp of VIEWPORTS) {
  test(`comptes liés (${vp.name}) : 2 comptes, sélecteur, échanges, pronostic`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    const discordId = String(Date.now()) + String(Math.floor(Math.random() * 1000));
    discordIds.push(discordId);
    const ctx = await browser.newContext({ viewport: vp });
    await insecureCookies(ctx, baseURL!);
    // Limites de débit par adresse : une adresse par test.
    await ctx.setExtraHTTPHeaders({
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.72.${Math.floor(Math.random() * 250)}`,
    });
    const page = await ctx.newPage();

    // Deux comptes, chacun lie le même Discord : un groupe, le premier est principal.
    const first = await register(ctx, page, baseURL!);
    await linkDiscord(ctx, page, baseURL!, discordId);
    const second = await register(ctx, page, baseURL!);
    await linkDiscord(ctx, page, baseURL!, discordId);
    const group = page.getByTestId('linked-group').locator('li');
    await expect(group).toHaveCount(2);
    await expect(group.filter({ hasText: first.username })).toContainText('★');
    await expect(group.filter({ hasText: second.username })).toContainText('actif');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/linked-accounts-${vp.name}.png`, fullPage: true });

    // Sélecteur du menu (tiroir sur mobile) : passer au premier compte, même page rechargée.
    await page.goto('/codex');
    if (vp.name === 'mobile') await page.getByRole('button', { name: /Plus/ }).click();
    await page.getByTestId('account-switch').click();
    await expect(page.getByTestId(`switch-${second.username}`)).toBeDisabled();
    await page.screenshot({ path: `captures/account-switcher-${vp.name}.png` });
    await page.getByTestId(`switch-${first.username}`).click();
    await expect(page.getByTestId('switched-banner')).toContainText(first.username);
    await expect(page).toHaveURL(/\/codex$/);
    const me = await (await page.request.get('/api/me')).json();
    expect(me.username).toBe(first.username);

    // Échanges entre comptes liés : doublon accepté, dernier exemplaire refusé.
    const copies = async (userId: number) =>
      (
        await pool.query<{ id: string; quantity: number }>(
          `select id, quantity from user_cards where user_id = $1 order by quantity desc, id`,
          [userId],
        )
      ).rows;
    const mine = await copies(first.id);
    const theirs = await copies(second.id);
    const single = await page.request.post('/api/trades', {
      data: { to: second.username, give: [Number(mine[1]!.id)], take: [Number(theirs[0]!.id)] },
    });
    expect(single.status()).toBe(409);
    const dup = await page.request.post('/api/trades', {
      data: { to: second.username, give: [Number(mine[0]!.id)], take: [Number(theirs[0]!.id)] },
    });
    expect(dup.status(), await dup.text()).toBe(201);

    // Pronostic : fait par le compte actif, recopié sur l'autre compte du groupe.
    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    const admin = await register(adminCtx, adminPage, baseURL!, 'adm');
    await pool.query(`update users set role = 'admin' where id = $1`, [admin.id]);
    await staffSession(pool, adminCtx, admin.id);
    const code = `E2EL${vp.name === 'mobile' ? 'M' : 'D'}${Math.floor(Math.random() * 9000 + 1000)}`;
    const ev = await adminPage.request.post('/api/admin/events', {
      data: {
        code,
        name: 'Comptes liés',
        type: 'esport',
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
    });
    expect(ev.ok()).toBe(true);
    await adminPage.request.put(`/api/admin/events/${code}/matches`, {
      data: {
        matches: [
          {
            phase: 'Finale',
            startsAt: new Date(Date.now() + 86_400_000).toISOString(),
            teamA: 'Rouges',
            teamB: 'Bleus',
            outsider: null,
          },
        ],
      },
    });
    await pool.query(`update events set status = 'active' where code = $1`, [code]);
    await page.goto('/evenements');
    await page.getByTestId(`event-${code}`).click();
    const match = page.getByTestId('event-matches').locator('li').first();
    await match.getByRole('button', { name: /Bleus/ }).click();
    await expect(match.getByRole('button', { name: /Bleus/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const { rows } = await pool.query<{ user_id: number; pick: string }>(
      `select p.user_id, p.pick from event_predictions p join event_matches m on m.id = p.match_id
       join events e on e.id = m.event_id where e.code = $1 order by p.user_id`,
      [code],
    );
    expect(rows).toEqual([
      { user_id: first.id, pick: 'b' },
      { user_id: second.id, pick: 'b' },
    ]);
    await adminCtx.close();
    await ctx.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`back-office Discord et Twitch (${vp.name}) : recherche et groupe`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const discordId = String(Date.now()) + String(Math.floor(Math.random() * 1000));
    discordIds.push(discordId);
    const ctx = await browser.newContext({ viewport: vp });
    await ctx.setExtraHTTPHeaders({
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.73.${Math.floor(Math.random() * 250)}`,
    });
    const page = await ctx.newPage();
    const a = await register(ctx, page, baseURL!);
    const b = await register(ctx, page, baseURL!);
    await pool.query(
      `insert into discord_accounts (discord_id, username) values ($1, 'dc_admin')`,
      [discordId],
    );
    await pool.query(
      `insert into discord_links (discord_id, user_id, is_primary) values ($1, $2, true), ($1, $3, false)`,
      [discordId, a.id, b.id],
    );
    const admin = await register(ctx, page, baseURL!, 'adm');
    await pool.query(`update users set role = 'admin' where id = $1`, [admin.id]);
    await staffSession(pool, ctx, admin.id);
    await page.goto(`${ADMIN_URL}discord`);
    await expect(page.getByTestId('admin-bot')).toBeVisible();
    await page.getByLabel('Rechercher un joueur').fill(discordId);
    await page.getByTestId('admin-links').getByRole('button', { name: 'Chercher' }).click();
    await page.getByRole('button', { name: a.username }).click();
    await expect(page.getByTestId('admin-links-detail').locator('.linked-group li')).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/admin-links-${vp.name}.png`, fullPage: true });
    await ctx.close();
  });
}

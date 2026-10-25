import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Échanges (lot 6, FEATURE_TRADES ouvert en dev) : proposition depuis le profil d'un joueur,
 * acceptation, cartes échangées. Captures mobile et desktop. Comptes supprimés à la fin.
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

/** Joueur de 30 jours avec 2 exemplaires de 4 cartes Combo connues (décalées de `offset`). */
async function player(page: Page, baseURL: string, offset: number) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.63.${Math.floor(Math.random() * 250)}`;
  const username = `troc_${id}`;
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
  test(`échange (${vp.name}) : proposition, acceptation`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 0);
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 10);

    await a.goto(`/joueur/${bruno}`);
    await a.getByTestId('profile-trade').click();
    await expect(a.getByTestId('trade-new')).toBeVisible();
    await a.getByTestId('trade-mine').locator('.pxcard').first().click();
    await a.getByTestId('trade-theirs').locator('.pxcard').first().click();
    await expect(a.getByTestId('trade-summary').locator('.pxcard')).toHaveCount(2);
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/trade-new-${vp.name}.png`, fullPage: true });
    await a.getByTestId('trade-submit').click();
    await expect(a).toHaveURL(/\/echanges$/);
    await expect(a.getByTestId('trades-outgoing').locator('li.trade')).toHaveCount(1);

    await b.goto('/echanges');
    const incoming = b.getByTestId('trades-incoming').locator('li.trade');
    await expect(incoming).toContainText(alice);
    // Cartes à la taille du classeur ; un appui ouvre la carte en grand (retours B5).
    const shown = incoming.locator('.trade-cards .pxcard').first();
    const box = await shown.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(vp.width < 640 ? 90 : 140);
    await shown.click();
    const zoom = b.getByTestId('card-zoom');
    await expect(zoom).toContainText('Rareté');
    await expect(zoom).toContainText('Édition');
    await expect(zoom).toContainText('Dans ton classeur');
    await b.screenshot({ path: `captures/trade-zoom-${vp.name}.png` });
    await zoom.getByRole('button', { name: 'Fermer' }).click();
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/trades-${vp.name}.png`, fullPage: true });
    await incoming.getByTestId('trade-accept').click();
    await expect(b.getByTestId('trades-history')).toContainText('Échange fait');
    const { rows } = await pool.query(
      `select count(*)::int as n from user_cards uc join users u on u.id = uc.user_id
       where u.username = $1 and uc.quantity = 1`,
      [alice],
    );
    // Alice : une carte passée à 1 exemplaire, une nouvelle reçue à 1 exemplaire.
    expect(rows[0].n).toBe(2);
    await ctxA.close();
    await ctxB.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`succès (${vp.name}) : page depuis le profil`, async ({ page, baseURL }) => {
    await page.setViewportSize(vp);
    const me = await player(page, baseURL!, 20);
    await page.goto(`/joueur/${me}`);
    await page.getByTestId('profile-achievements').click();
    await expect(page.getByTestId('achievement-cards')).toContainText('Collection');
    await expect(page.getByTestId('achievement-cards').locator('.is-done')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/achievements-${vp.name}.png`, fullPage: true });
  });
}

for (const vp of VIEWPORTS) {
  test(`partage du tirage (${vp.name}) : image 1080 × 1350 depuis le récap`, async ({
    page,
    browserName,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(vp);
    await page.goto('/dev/animations');
    await page.getByTestId('toggle-reduced').check();
    await page.getByTestId('open-7').click();
    await page.getByTestId('tear').click();
    await page.getByTestId('reveal-all').click();
    await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'recap');
    await page.screenshot({ path: `captures/share-recap-${vp.name}.png` });
    await page.getByTestId('share-draw').click();
    const img = page.getByTestId('share-preview').locator('img');
    await expect(img).toBeVisible();
    const size = await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);
    expect(size).toEqual([1080, 1350]);
    await page.screenshot({ path: `captures/share-preview-${vp.name}.png` });
    // L'image elle-même, telle qu'elle sera partagée (Playwright ne suit pas le téléchargement
    // d'un lien blob: dans WebKit).
    if (browserName !== 'chromium') return;
    const download = page.waitForEvent('download');
    await page.getByTestId('share-preview').getByRole('link', { name: 'Télécharger' }).click();
    await (await download).saveAs(`captures/share-image-${vp.name}.png`);
  });
}

test('bandeau Hall of Fame en direct : le tirage d’un autre joueur s’annonce', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const a = await ctx.newPage();
  await player(a, baseURL!, 30);
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  const bruno = await player(b, baseURL!, 40);
  await a.goto('/codex');
  await a.waitForTimeout(4000); // le flux est ouvert et le lecteur a noté le dernier drop
  await pool.query(
    `insert into drop_events (kind, user_id, card_id)
     select 'card_drop_hof', u.id, (select card_id from user_cards where user_id = u.id limit 1)
     from users u where u.username = $1`,
    [bruno],
  );
  const banner = a.getByTestId('hof-banner');
  await expect(banner).toContainText(bruno, { timeout: 15_000 });
  await a.screenshot({ path: 'captures/hof-banner-live-mobile.png' });
  await ctx.close();
  await ctxB.close();
});

test('sons : déchirure neutre, aucune note avant la révélation, option dans Paramètres', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  // Espion Web Audio : notes (oscillateurs) et bruits (déchirure).
  await page.addInitScript(() => {
    const w = window as unknown as { __osc: number; __noise: number };
    w.__osc = 0;
    w.__noise = 0;
    const proto = AudioContext.prototype;
    const osc = proto.createOscillator;
    const buf = proto.createBufferSource;
    proto.createOscillator = function (this: AudioContext) {
      w.__osc++;
      return osc.call(this);
    };
    proto.createBufferSource = function (this: AudioContext) {
      w.__noise++;
      return buf.call(this);
    };
  });
  const count = () =>
    page.evaluate(() => {
      const w = window as unknown as { __osc: number; __noise: number };
      return { osc: w.__osc, noise: w.__noise };
    });
  await page.goto('/dev/animations');
  await page.getByTestId('open-1').click();
  await page.getByTestId('tear').click();
  expect(await count()).toEqual({ osc: 0, noise: 1 });
  await page.waitForTimeout(2500); // fin de la déchirure, cartes face cachée
  expect((await count()).osc).toBe(0);
  await page.getByTestId('reveal-all').click();
  await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'recap');
  await expect.poll(async () => (await count()).osc).toBeGreaterThan(0);

  // Option « Sons » : coupée, plus rien ne joue.
  await player(page, baseURL!, 50);
  await page.goto('/reglages');
  await page.getByTestId('setting-sound').uncheck();
  await expect(page.getByTestId('setting-volume')).toBeDisabled();
  await page.screenshot({ path: 'captures/settings-sound-mobile.png' });
  await page.goto('/dev/animations');
  await page.getByTestId('open-1').click();
  await page.getByTestId('tear').click();
  await page.getByTestId('reveal-all').click();
  await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'recap');
  expect(await count()).toEqual({ osc: 0, noise: 0 });
});

for (const vp of VIEWPORTS) {
  test(`marché fermé, testé par des admins (${vp.name}) : vente puis achat en coins`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    await pool.query(`update feature_flags set enabled = false where key = 'FEATURE_MARKET'`);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 60);
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 70);
    await pool.query(`update users set role = 'admin' where username = any($1)`, [[alice, bruno]]);
    await pool.query(`update users set coins = 1000 where username = $1`, [bruno]);

    // Alice met un doublon en vente (Combo : 15 coins minimum).
    await a.goto('/marche?onglet=vendre');
    await expect(a.getByTestId('market-admin-note')).toBeVisible();
    await a.getByTestId('market-sellable').locator('.pxcard').first().click();
    await a.getByTestId('market-price').fill('40');
    await expect(a.getByTestId('market-sell')).toContainText('Tu toucheras 36 coins');
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/market-sell-${vp.name}.png`, fullPage: true });
    await a.getByTestId('market-list').click();
    await expect(a.getByText('est en vente pour 40 coins')).toBeVisible();

    // Bruno l'achète.
    await b.goto('/marche');
    const item = b.getByTestId('market-listings').locator('li', { hasText: alice });
    await expect(item).toContainText('40 coins');
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/market-buy-${vp.name}.png`, fullPage: true });
    await item.getByTestId('market-buy').click();
    await b
      .getByTestId('market-confirm')
      .getByRole('button', { name: 'Confirmer l’achat' })
      .click();
    await expect(b.getByText('est dans ton classeur')).toBeVisible();
    await expect(b.getByTestId('market-coins')).toContainText('960');

    await a.goto('/marche?onglet=ventes');
    await expect(a.getByTestId('market-history')).toContainText('reçu 36 coins');
    await a.screenshot({ path: `captures/market-mine-${vp.name}.png`, fullPage: true });
    await ctxA.close();
    await ctxB.close();
  });
}

test('coins en mode test : un admin crédite gratuitement depuis le Marché', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const me = await player(page, baseURL!, 80);
  await pool.query(`update users set role = 'admin' where username = $1`, [me]);
  await page.goto('/marche?onglet=coins');
  await expect(page.getByTestId('coins-test-note')).toContainText('Mode test');
  await page.getByTestId('coins-buy-moyen').click();
  await expect(page.getByText('crédités (mode test, gratuit)')).toBeVisible();
  await expect(page.getByTestId('market-coins')).toContainText('1 200');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/market-coins-mobile.png', fullPage: true });
});

test('succès (retours D2) : catalogue, secrets cachés, toast de déblocage', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const me = await player(page, baseURL!, 30);
  // Un Boss dans la collection : « Premier Boss » se débloque à la visite de la page.
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select u.id, c.id, 'normal', false, 1 from users u, cards c
     where u.username = $1 and c.rarity = 'boss' and c.series_id = (select max(id) from series)
     order by c.id limit 1`,
    [me],
  );
  await page.goto('/succes');
  await expect(page.getByTestId('special-first_boss')).toHaveClass(/is-done/);
  await page.getByTestId('achievement-filter-secret').click();
  await expect(page.getByTestId('achievement-specials').locator('li')).toHaveCount(5);
  await expect(page.getByTestId('special-own_pong')).toContainText('???');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/achievements-secrets-mobile.png', fullPage: true });
  await page.getByTestId('achievement-filter-all').click();
  // Toast : le succès débloqué s'annonce (relecture toutes les 20 s).
  await expect(page.getByTestId('achievement-toast')).toContainText('Premier Boss', {
    timeout: 30_000,
  });
  await page.screenshot({ path: 'captures/achievement-toast-mobile.png' });
});

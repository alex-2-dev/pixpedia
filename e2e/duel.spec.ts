import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Duel jouable (lot 4b, FEATURE_DUEL ouvert en dev) : écran Combat, constructeur de deck, duel
 * contre un bot jusqu'à la fin, tutoriel guidé. Captures mobile et desktop. Les comptes créés
 * sont supprimés à la fin.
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

async function player(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.61.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `duel_${id}`,
      email: `duel_${id}@example.fr`,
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
  // Collection : 2 exemplaires de 20 Starter et Bonus connus (deck de 15 cartes possible).
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, c.id, 'normal', false, 2 from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
       and c.rarity in ('starter', 'bonus') and g.cover_image_id is not null
     order by c.rarity desc, c.id limit 20`,
    [userId],
  );
  return userId;
}

for (const vp of VIEWPORTS) {
  test(`combat (${vp.name}) : deck, duel contre un bot, fin`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(vp);
    await player(page, baseURL!);
    await page.goto('/combat');
    await expect(page.getByTestId('combat-hub')).toBeVisible();
    await expect(page.getByTestId('combat-rank')).toContainText('Placement');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/combat-hub-${vp.name}.png`, fullPage: true });

    // Constructeur : 15 cartes choisies une à une, compteur et budget.
    await page.getByTestId('new-deck').click();
    const pool_ = page.getByTestId('deck-pool');
    await expect(pool_.locator('button.duel-tile').first()).toBeVisible();
    const tiles = pool_.locator('button.duel-tile');
    for (let i = 0; i < 15; i++) {
      await tiles.nth(Math.floor(i / 2) + 0).click();
    }
    await expect(page.getByTestId('deck-summary')).toContainText('15 / 15 cartes');
    await page.screenshot({ path: `captures/deck-builder-${vp.name}.png` });
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page).toHaveURL(/\/combat$/);

    // Entraînement contre un bot : pose, position, validation, résultat.
    const socket = page.waitForEvent('websocket');
    await page.getByTestId('bot-normal').click();
    await expect(page).toHaveURL(/\/combat\/duel\/\d+/);
    // Temps réel : l'écran ouvre le WebSocket du duel.
    expect((await socket).url()).toMatch(/\/api\/duels\/\d+\/ws$/);
    const hand = page.getByTestId('my-hand');
    await expect(hand.locator('button.duel-tile')).toHaveCount(4);
    await hand.locator('button.duel-tile:not([disabled])').first().click();
    await page.getByTestId('pos-attack').click();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/duel-choice-${vp.name}.png` });
    await page.getByTestId('duel-submit').click();
    await expect(page.getByTestId('duel-result')).toBeVisible();
    await expect(page.locator('.duel-bar')).toContainText('Tour 2');
    await page.screenshot({ path: `captures/duel-result-${vp.name}.png` });

    // Quelques tours de plus, puis abandon : écran de fin.
    for (let t = 0; t < 3; t++) {
      const free = hand.locator('button.duel-tile:not([disabled])');
      if (await free.count()) await free.first().click();
      const submit = page.getByTestId('duel-submit');
      if (await submit.isEnabled()) await submit.click();
      await page.waitForTimeout(300);
    }
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Abandonner' }).click();
    await expect(page.getByTestId('duel-end')).toContainText('Défaite');
    await page.screenshot({ path: `captures/duel-end-${vp.name}.png` });
  });

  test(`tutoriel (${vp.name}) : bulles, scénario, pack de combat`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(vp);
    await player(page, baseURL!);
    await page.goto('/combat');
    await page.getByTestId('combat-tutorial').getByRole('button').click();
    await expect(page).toHaveURL(/\/combat\/duel\/\d+/);
    const bubble = page.getByTestId('tuto-bubble');
    // Raconté par Pix (25/10) : sa bulle, son texte écrit lettre par lettre.
    await expect(bubble.locator('.pix')).toBeVisible();
    await expect(bubble).toContainText('Chaque carte est un vrai jeu');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/tutorial-${vp.name}.png` });
    // Combat v2 : 5 tours, 4 KO (attaque, parade, charge, élan, relève).
    for (let turn = 1; turn <= 5; turn++) {
      // Bulles du tour, puis le choix (le scénario est imposé par le serveur).
      while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
      const free = page.getByTestId('my-hand').locator('button.duel-tile:not([disabled])');
      if (await free.count()) await free.first().click();
      if (turn === 3) {
        // Aperçu des dégâts et trois postures avant de valider.
        await expect(page.getByTestId('pos-charge')).toBeVisible();
        await expect(page.getByTestId('duel-preview')).toBeVisible();
        await expect(page.getByTestId('their-ko')).toBeVisible();
        // Résultat du tour, aperçu et relève : tout tient sans défilement (retours B2).
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `captures/duel-v2-choice-${vp.name}.png` });
        const fits = await page.evaluate(
          () => document.documentElement.scrollHeight <= window.innerHeight,
        );
        expect(fits).toBe(true);
      }
      await page.getByTestId('duel-submit').click();
      if (turn < 5) await expect(page.locator('.duel-bar')).toContainText(`Tour ${turn + 1}`);
    }
    await expect(page.getByTestId('duel-end')).toContainText('Tutoriel terminé');
    await expect(page.getByTestId('tuto-end-pix').locator('[data-mood="happy"]')).toBeVisible();
    await expect(page.getByTestId('duel-end')).toContainText('+1 pack de combat');
    await page.screenshot({ path: `captures/tutorial-end-${vp.name}.png` });
    // Le pack gagné s'ouvre avec son visuel de combat (rouge sang, épées croisées).
    await page.getByTestId('duel-end').getByRole('button', { name: 'Ouvrir' }).click();
    await expect(page).toHaveURL(/\/ouverture/);
    await expect(page.locator('[data-pack="combat"]').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/combat-pack-${vp.name}.png` });
  });
}

test('deck (retours A2) : toute la collection, coût croissant, filtres, budget, duel', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const userId = await player(page, baseURL!);
  // Collection du testeur : beaucoup de cartes chères (Boss à Hall of Fame) en plus des Starter.
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, c.id, 'normal', false, 1 from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
       and c.rarity in ('combo', 'boss', 'final', 'hof')
     order by c.id limit 120
     on conflict do nothing`,
    [userId],
  );
  await page.goto('/combat/deck/nouveau');
  const pool_ = page.getByTestId('deck-pool');
  const costs = async () =>
    pool_.locator('.dt-cost').evaluateAll((els) => els.map((e) => Number(e.textContent)));
  await expect(pool_.locator('button.duel-tile').first()).toBeVisible();
  // Coût croissant, jamais au-delà de 6.
  const first = await costs();
  expect(first).toEqual([...first].sort((a, b) => a - b));
  expect(Math.max(...first)).toBeLessThanOrEqual(6);
  // Toute la collection : « Voir plus » montre les suivantes.
  const before = first.length;
  await page.getByTestId('deck-more').click();
  expect((await costs()).length).toBeGreaterThan(before);
  // Puce de coût : seulement les cartes à 1.
  await page.getByRole('button', { name: '1', exact: true }).first().click();
  expect(new Set(await costs())).toEqual(new Set([1]));
  await page.getByRole('button', { name: '1', exact: true }).first().click();

  // Deck : les cartes les moins chères d'abord, jusqu'à 15 ; budget en direct.
  const tiles = pool_.locator('button.duel-tile:not([aria-disabled]):not([disabled])');
  for (let i = 0; i < 15; i++) await tiles.first().click();
  await expect(page.getByTestId('deck-summary')).toContainText('15 / 15 cartes');
  await expect(page.getByTestId('deck-budget')).toContainText('Deck complet et dans le budget');
  // Une carte de plus ne rentre pas : grisée, avec la raison.
  await expect(pool_.locator('button.duel-tile[aria-disabled="true"]').first()).toHaveAttribute(
    'title',
    'Deck complet',
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/deck-builder-budget.png', fullPage: true });
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/combat$/);
  await page.getByTestId('bot-normal').click();
  await expect(page).toHaveURL(/\/combat\/duel\/\d+/);
  await expect(page.getByTestId('my-hand').locator('button.duel-tile')).toHaveCount(4);
});

test('tutoriel (retours A3) : la carte adverse détruite reste visible 1,2 s, journal', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await player(page, baseURL!);
  await page.goto('/combat');
  await page.getByTestId('combat-tutorial').getByRole('button').click();
  const bubble = page.getByTestId('tuto-bubble');
  const gone = page.getByTestId('their-destroyed');
  let seen = false;
  for (let t = 0; t < 12 && !seen; t++) {
    if (await page.getByTestId('duel-end').count()) break;
    while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
    const free = page.getByTestId('my-hand').locator('button.duel-tile:not([disabled])');
    await expect(free.first().or(page.getByTestId('duel-end'))).toBeVisible();
    if (await page.getByTestId('duel-end').count()) break;
    // Une bulle du tutoriel peut revenir par-dessus la main : on la ferme d'abord, comme un joueur.
    while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
    await free.first().click();
    while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
    await page.getByTestId('duel-submit').click();
    await expect(page.getByTestId('duel-result')).toBeVisible();
    if (await gone.count()) {
      seen = true;
      // Nom, dégâts ; le bris ne commence qu'après le retournement + 1,2 s lisible.
      await expect(gone).toContainText('détruite');
      // Pix commente la carte battue (tutoriel raconté, 25/10).
      await expect(page.getByTestId('tuto-destroyed')).toContainText('Bien joué');
      const timing = await gone.evaluate((el) =>
        el.getAnimations().map((a) => ({
          name: (a as CSSAnimation).animationName,
          delay: Number(a.effect?.getTiming().delay ?? 0),
        })),
      );
      const out = timing.find((a) => a.name.startsWith('duel-gone') && a.delay > 0);
      expect(out?.delay).toBeGreaterThanOrEqual(1500);
      await page.screenshot({ path: 'captures/duel-destroyed-mobile.png' });
      await expect(page.getByTestId('duel-result')).toContainText('Tu as battu');
      // Le journal garde le tour après coup.
      await page.getByTestId('duel-log-toggle').click();
      await expect(page.getByTestId('duel-log')).toContainText('Tu as battu');
      await page.getByTestId('duel-log-toggle').click();
    }
    await expect(page.getByTestId('duel-result')).toHaveCount(0, { timeout: 6000 });
  }
  expect(seen).toBe(true);
});

for (const vp of [
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '390x844', width: 390, height: 844 },
]) {
  test(`duel (retours B2) : tient à l'écran sans défilement (${vp.name})`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await player(page, baseURL!);
    await page.goto('/combat');
    await page.getByTestId('combat-tutorial').getByRole('button').click();
    await expect(page.getByTestId('my-hand').locator('button.duel-tile').first()).toBeVisible();
    // Bulles du tutoriel fermées : on mesure l'écran de jeu lui-même.
    const bubble = page.getByTestId('tuto-bubble');
    while (await bubble.isVisible()) await bubble.getByRole('button').first().click();
    await page.evaluate(() => document.fonts.ready);
    const size = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      view: window.innerHeight,
    }));
    if (size.scroll > size.view) {
      console.log(
        'B2',
        vp.name,
        await page.evaluate(() =>
          ['.duel-bar', '.duel-arena', '.duel-dock', '.duel-hand', 'main', '.tabbar']
            .map((q) => {
              const r = document.querySelector(q)?.getBoundingClientRect();
              return r ? `${q}:${Math.round(r.top)}+${Math.round(r.height)}` : `${q}:-`;
            })
            .join(' '),
        ),
      );
    }
    await page.screenshot({ path: `captures/duel-fit-${vp.name}.png` });
    expect(size.scroll).toBeLessThanOrEqual(size.view);
  });
}

test('fiche : un Hall of Fame en Édition Combat se choisit dans « Exemplaire »', async ({
  page,
  baseURL,
}) => {
  const userId = await player(page, baseURL!);
  const { rows } = await pool.query(
    `select c.id from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and c.rarity = 'hof' and g.cover_image_id is not null
     order by c.id limit 1`,
  );
  const cardId = rows[0].id as number;
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, combat) values
       ($1, $2, 'normal', false, false), ($1, $2, 'normal', true, true)`,
    [userId, cardId],
  );
  await page.goto(`/carte/${cardId}`);
  const select = page.getByLabel('Exemplaire affiché');
  await expect(select.locator('option')).toHaveCount(2);
  await expect(select.locator('option').filter({ hasText: 'Combat' })).toHaveCount(1);
  // L'Édition Combat est choisie d'office, avec son effet sur la carte.
  await expect(select).toHaveValue(/\d+/);
  await expect(page.locator('.detail-card [data-overlay="combat"]')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/combat-hof-detail.png' });
  // Repasser sur l'exemplaire normal retire l'effet.
  await select.selectOption({ label: (await select.locator('option').first().textContent())! });
  await expect(page.locator('.detail-card [data-overlay="combat"]')).toHaveCount(0);
});

test('défi : recherche d’un joueur, défi, acceptation, duel amical', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const aId = await player(page, baseURL!);
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const page2 = await ctx.newPage();
  const bId = await player(page2, baseURL!);
  const bName = (await pool.query('select username from users where id = $1', [bId])).rows[0]
    .username as string;
  // Un deck réglementaire pour chacun, par l'API.
  for (const [p, uid] of [
    [page, aId],
    [page2, bId],
  ] as const) {
    const { rows } = await pool.query(
      'select card_id from user_cards where user_id = $1 order by card_id limit 8',
      [uid],
    );
    const cards = rows.map((r, i) => ({ cardId: r.card_id as number, count: i < 7 ? 2 : 1 }));
    const res = await p.request.post('/api/duel/decks', { data: { name: 'Deck défi', cards } });
    expect(res.ok()).toBe(true);
  }

  // A : cherche B par son pseudo (sans casse) et le défie.
  await page.goto('/combat');
  const search = page.getByTestId('player-search');
  await search.fill(bName.slice(0, 8).toUpperCase());
  await expect(page.getByTestId('player-results')).toContainText(bName);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/combat-challenge-mobile.png', fullPage: true });
  await page.getByTestId(`challenge-${bName}`).click();
  await expect(page.getByTestId('challenges-outgoing')).toContainText(bName);

  // B : voit le défi reçu et l'accepte.
  await page2.goto('/combat');
  const incoming = page2.getByTestId('challenges-incoming');
  await expect(incoming).toBeVisible({ timeout: 15_000 });
  await page2.screenshot({ path: 'captures/combat-incoming-mobile.png' });
  await incoming.getByRole('button', { name: 'Accepter' }).click();
  await expect(page2).toHaveURL(/\/combat\/duel\/\d+/);

  // A : emmené dans le même duel dès que B a accepté.
  await expect(page).toHaveURL(/\/combat\/duel\/\d+/, { timeout: 15_000 });
  expect(page.url().split('/').pop()).toBe(page2.url().split('/').pop());
  await expect(page.locator('.duel-mode')).toContainText('amical');
  await ctx.close();
});

test('classé : après le placement, on attend un joueur sans bot imposé', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const uid = await player(page, baseURL!);
  await pool.query(
    `insert into duel_ratings (user_id, season_key, games) values ($1, 0, 5)
     on conflict (user_id, season_key) do update set games = 5`,
    [uid],
  );
  const { rows } = await pool.query(
    'select card_id from user_cards where user_id = $1 order by card_id limit 8',
    [uid],
  );
  const cards = rows.map((r, i) => ({ cardId: r.card_id as number, count: i < 7 ? 2 : 1 }));
  expect((await page.request.post('/api/duel/decks', { data: { name: 'Deck', cards } })).ok()).toBe(
    true,
  );
  await page.goto('/combat');
  await expect(page.getByTestId('ranked-start')).toContainText('Chercher un adversaire');
  await page.getByTestId('ranked-start').click();
  const queue = page.getByTestId('queue');
  await expect(queue).toContainText('Recherche d’un adversaire');
  // Aucun bot ne prend le relais : toujours en recherche après quelques secondes.
  await page.waitForTimeout(5000);
  await expect(queue).toBeVisible();
  await expect(page).toHaveURL(/\/combat$/);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByTestId('ranked-start')).toBeVisible();
});

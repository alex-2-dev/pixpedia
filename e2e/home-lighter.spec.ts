import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Accueil allégé (28/12) : badge de série sur mobile, bloc d'événement réduit à une ligne une fois
 * les packs du jour ouverts, message Discord selon la situation, carousel de tous les packs. Les
 * réponses qui dépendent d'une saison ou d'un événement en cours sont simulées.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

// Des requêtes simulées peuvent être en route à la fin d'un test.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

async function player(page: Page, baseURL: string, packs = 3) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.81.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `leger_${id}`,
      email: `leger_${id}@example.fr`,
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
  await pool.query(
    'update users set packs_available = $2, packs_updated_at = now() where id = $1',
    [userId, packs],
  );
  return userId;
}

/** `/flags` : lots ouverts pour ce test, sans toucher à la base. */
async function flags(page: Page, on: string[]) {
  await page.route('**/api/flags', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    for (const f of on) body.flags[f] = true;
    await route.fulfill({ response: r, json: body });
  });
}

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );

test.describe('série', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await flags(page, ['FEATURE_ECONOMY']);
    await player(page, baseURL!);
    await page.route('**/api/me', async (route) => {
      const r = await route.fetch();
      const body = await r.json();
      body.streak = { days: 128, today: null, next: { shards: 20, seasonPacks: 0 }, inDays: 2 };
      await route.fulfill({ response: r, json: body });
    });
  });

  for (const width of [320, 390]) {
    test(`mobile ${width} px : badge sur la ligne de Missions et Packs, menu refermable`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const badge = page.getByTestId('quick-streak');
      await expect(badge).toHaveAccessibleName('Série de 128 jours');
      await expect(page.getByTestId('streak')).toBeHidden();
      await expect(page.getByTestId('quick-missions')).toContainText(/\d+\/\d+/);
      await page.evaluate(() => document.fonts.ready);
      const boxes = await Promise.all(
        ['quick-streak', 'quick-missions', 'quick-packs'].map(
          async (t) => (await page.getByTestId(t).boundingBox())!,
        ),
      );
      expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1);
      expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
      for (const b of boxes) expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
      await noOverflow(page);

      const menu = page.getByTestId('quick-streak-menu');
      await badge.click();
      await expect(menu).toContainText('Prochain cadeau dans 2 jours : 20 éclats.');
      await expect(menu).toContainText('Un jour manqué est pardonné');
      await menu.getByRole('button', { name: 'Fermer' }).click();
      await expect(menu).toHaveCount(0);
      await badge.click();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(badge).toBeFocused();
      await badge.click();
      await page.mouse.click(width / 2, 200);
      await expect(menu).toHaveCount(0);
    });
  }

  test('desktop : bloc complet, pas de badge', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByTestId('streak')).toContainText('Série · 128 jours');
    await expect(page.getByTestId('quick-streak')).toBeHidden();
  });
});

test.describe('événement', () => {
  const event = (over: object) => ({
    code: 'ESSAI',
    name: 'Événement d’essai',
    type: 'thematic',
    status: 'active',
    description: '',
    startsAt: '2026-01-01T00:00:00Z',
    endsAt: '2099-01-01T00:00:00Z',
    ...over,
  });

  test('bloc, puis ligne après récupération, puis bloc après la remise à zéro', async ({
    page,
    baseURL,
  }) => {
    await flags(page, ['FEATURE_EVENTS']);
    await player(page, baseURL!);
    let pack: object = { left: 1, total: 2, collected: false, nextAt: null };
    let status = 'active';
    await page.route('**/api/events', (route) =>
      route.fulfill({ json: { current: [event({ pack, status })], upcoming: [], past: [] } }),
    );
    await page.goto('/');
    await expect(page.getByTestId('event-banner')).toContainText('Événement d’essai');
    await expect(page.getByTestId('event-collected')).toHaveCount(0);

    // Récupéré : la remise à zéro est proche, la page se relit seule à l'heure dite.
    pack = {
      left: 0,
      total: 2,
      collected: true,
      nextAt: new Date(Date.now() + 6000).toISOString(),
    };
    await page.goto('/codex');
    await page.goBack();
    const line = page.getByTestId('event-collected');
    await expect(line).toContainText('Packs du jour récupérés');
    await expect(line.getByRole('link')).toHaveAttribute('href', /\/evenements\/ESSAI$/);
    await expect(page.getByTestId('event-banner')).toHaveCount(0);

    pack = { left: 2, total: 2, collected: false, nextAt: null };
    await expect(page.getByTestId('event-banner')).toBeVisible({ timeout: 15_000 });
    await expect(line).toHaveCount(0);

    // Terminé : plus rien.
    status = 'results';
    await page.reload();
    await expect(page.getByTestId('home-quick')).toBeVisible();
    await expect(page.getByTestId('event-banner')).toHaveCount(0);
    await expect(line).toHaveCount(0);
  });
});

test.describe('Discord', () => {
  for (const [name, status, prompt, button] of [
    ['serveur rejoint et compte associé', { linked: true, inGuild: true }, null, null],
    [
      'compte associé, serveur non rejoint',
      { linked: true, inGuild: false },
      'join',
      'join-discord',
    ],
    [
      'serveur rejoint, compte non associé',
      { linked: false, inGuild: true },
      'link',
      'link-discord',
    ],
    ['ni l’un ni l’autre', { linked: false, inGuild: false }, 'default', 'join-discord'],
    ['API en erreur', null, 'default', 'join-discord'],
  ] as const) {
    test(name, async ({ page, baseURL, browserName }) => {
      await player(page, baseURL!);
      const answered = page.waitForResponse('**/api/me/discord-status');
      await page.route('**/api/me/discord-status', (route) =>
        status ? route.fulfill({ json: status }) : route.fulfill({ status: 500, json: {} }),
      );
      await page.goto('/');
      await answered;
      const panel = page.getByTestId('app-links');
      if (!prompt) {
        await expect(page.getByRole('heading', { name: 'Boutique' })).toBeVisible();
        // Sur iPhone, le panneau garde le seul bouton « Installer l'appli ».
        await expect(panel.getByRole('link')).toHaveCount(0);
        if (browserName === 'chromium') await expect(panel).toHaveCount(0);
        return;
      }
      await expect(panel).toHaveAttribute('data-prompt', prompt);
      await expect(panel.getByTestId(button)).toBeVisible();
      await expect(panel.getByRole('link')).toHaveCount(1);
    });
  }
});

test.describe('carousel de packs', () => {
  const slot = (key: string, count: number, over: object = {}) => ({
    key,
    code: key.split(':')[0],
    packTypeId: 999,
    name: `Pack ${key}`,
    count,
    nextAt: null,
    ...over,
  });
  const stock = (page: Page, packs: object[]) =>
    page.route('**/api/me/pack-stock', (route) => route.fulfill({ json: { packs } }));
  const current = (page: Page) => page.locator('.pack-slide.is-current');
  const MIX = [
    slot('season', 0, { nextAt: new Date(Date.now() + 3 * 3_600_000).toISOString() }),
    slot('event:ESSAI', 2, { event: 'ESSAI', name: 'Événement d’essai' }),
    slot('combat', 0),
    slot('nouveau-type', 1),
  ];

  for (const width of [320, 390, 768, 1440]) {
    test(`${width} px : ouvrables d’abord, les autres grisés, sans débordement`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await player(page, baseURL!, 0);
      await stock(page, MIX);
      await page.goto('/');
      const slides = page.locator('.pack-slide');
      await expect(slides).toHaveCount(6);
      expect(
        await slides.evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.testid)),
      ).toEqual(
        ['event:ESSAI', 'nouveau-type', 'standard', 'season', 'combat', 'shop'].map(
          (k) => `pack-slide-${k}`,
        ),
      );
      // Placé sur le premier pack ouvrable.
      await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-event:ESSAI');
      const season = page.getByTestId('pack-slide-season');
      await expect(season).toContainText(/Prochain pack dans [23]:\d\d:\d\d/);
      await expect(season.getByRole('button', { name: /^Ouvrir/ })).toBeDisabled();
      await expect(page.getByTestId('pack-slide-combat')).toContainText('Se gagne en duel classé');
      await noOverflow(page);
      // Bord du pack suivant visible, boutons d'au moins 44 px.
      const next = (await page.getByTestId('home-pack-nouveau-type').boundingBox())!;
      expect(next.x).toBeLessThan(width - 8);
      for (const b of await current(page).locator('.btn').all())
        expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    });
  }

  test('desktop : flèches désactivées aux bouts, clavier', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await player(page, baseURL!);
    await stock(page, MIX);
    await page.goto('/');
    const prev = page.getByRole('button', { name: 'Pack précédent' });
    const next = page.getByRole('button', { name: 'Pack suivant' });
    await expect(prev).toBeDisabled();
    await next.click();
    await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-event:ESSAI');
    await expect(prev).toBeEnabled();
    await page.keyboard.press('ArrowRight');
    await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-nouveau-type');
    await page.keyboard.press('End');
    await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-shop');
    await expect(next).toBeDisabled();
    await page.keyboard.press('Home');
    await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-standard');
    // Cliquer un pack voisin l'amène au centre, sans l'ouvrir.
    await page.getByTestId('home-pack-event:ESSAI').click();
    await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-event:ESSAI');
    await expect(page).not.toHaveURL(/ouverture/);
  });

  test('mouvement réduit, visuels lointains différés, zones de 44 px', async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await player(page, baseURL!);
    await stock(page, MIX);
    await page.goto('/');
    // Visuels des packs lointains pas encore dessinés, place déjà réservée.
    const shop = page.getByTestId('pack-slide-shop');
    await expect(shop.locator('.home-pack')).toBeEmpty();
    // Place du visuel dans sa diapositive (indépendante du défilement).
    const place = () =>
      shop.locator('.home-pack').evaluate((e: HTMLElement) => {
        const slide = e.parentElement!.getBoundingClientRect();
        const r = e.getBoundingClientRect();
        return [r.width, r.height, r.top - slide.top, slide.height];
      });
    const before = await place();
    // Aucune animation en cours dans le carousel, et déplacement immédiat.
    expect(
      await page
        .getByTestId('pack-carousel')
        .evaluate((e) => e.getAnimations({ subtree: true }).length),
    ).toBe(0);
    const track = page.locator('.pack-carousel__track');
    await track.focus();
    await page.keyboard.press('End');
    const left = await track.evaluate((e) => e.scrollLeft);
    expect(left).toBe(await track.evaluate((e) => e.scrollWidth - e.clientWidth));
    await expect(shop.locator('.home-pack')).not.toBeEmpty();
    expect(await place()).toEqual(before);
    // Flèches entières à l'écran, 44 px au moins.
    for (const name of ['Pack précédent', 'Pack suivant']) {
      const box = (await page.getByRole('button', { name }).boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(768);
      expect(
        await page.evaluate(
          ([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.pack-carousel__arrow'),
          [box.x + 2, box.y + 22],
        ),
      ).toBe(true);
    }
  });

  test('mobile : glisser change de pack sans l’ouvrir ni faire défiler la page', async ({
    page,
    baseURL,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'geste tactile envoyé par le protocole de Chromium');
    await page.setViewportSize({ width: 390, height: 844 });
    await player(page, baseURL!);
    await stock(page, MIX);
    await page.goto('/');
    const pack = page.getByTestId('home-pack');
    await pack.scrollIntoViewIfNeeded();
    const box = (await pack.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 60;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx = 0) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx, y }],
      });
    await touch('touchStart');
    for (let dx = -10; dx >= -160; dx -= 10) await touch('touchMove', dx);
    await touch('touchEnd');
    await expect(current(page)).toHaveAttribute('data-testid', 'pack-slide-event:ESSAI');
    await expect(page).not.toHaveURL(/ouverture/);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
    expect((await (await page.request.get('/api/openings/pending')).json()).openings).toHaveLength(
      0,
    );
  });

  test('ouvrir, puis retour sur le même pack avec la quantité à jour', async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await flags(page, ['FEATURE_DUEL']);
    const id = await player(page, baseURL!);
    await pool.query('update users set combat_packs = 2 where id = $1', [id]);
    await page.goto('/');
    const slide = page.getByTestId('pack-slide-combat');
    await page.getByTestId('pack-carousel').getByRole('group').first().focus();
    for (let i = 0; i < 9 && !(await slide.getAttribute('class'))!.includes('is-current'); i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
    }
    await slide.getByRole('button', { name: 'Ouvrir 1 : Pack de combat' }).click();
    await page.getByTestId('tear').click();
    await page.getByTestId('reveal-all').click();
    await expect(page.getByTestId('recap')).toBeVisible({ timeout: 20_000 });
    await page.goto('/');
    await expect(slide).toHaveClass(/is-current/);
    await expect(slide).toContainText('1 pack');
    // Au chargement suivant : de nouveau le premier pack ouvrable.
    await page.reload();
    await expect(page.getByTestId('pack-slide-standard')).toHaveClass(/is-current/);
  });

  test('chargement, puis erreur avec « Réessayer »', async ({ page, baseURL }) => {
    await player(page, baseURL!);
    let ok = false;
    await page.route('**/api/me/pack-stock', async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      return ok
        ? route.fulfill({ json: { packs: MIX } })
        : route.fulfill({ status: 500, json: {} });
    });
    await page.goto('/');
    await expect(page.getByRole('status', { name: 'Chargement des packs' })).toBeVisible();
    // Le pack standard reste ouvrable même si les autres n'ont pas répondu.
    await expect(page.getByTestId('home-pack')).toBeEnabled();
    ok = true;
    await page.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.locator('.pack-slide')).toHaveCount(6);
    await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0);
  });

  test('aucun pack ouvrable : standard grisé avec le délai', async ({ page, baseURL }) => {
    await player(page, baseURL!, 0);
    await stock(page, []);
    await page.goto('/');
    await expect(page.locator('.pack-slide')).toHaveCount(2);
    await expect(page.getByTestId('home-pack')).toBeDisabled();
    await expect(page.getByTestId('pack-slide-standard')).toContainText('Prochain pack dans');
  });
});

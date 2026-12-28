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
    test(name, async ({ page, baseURL }) => {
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
        await expect(panel).toHaveCount(0);
        return;
      }
      await expect(panel).toHaveAttribute('data-prompt', prompt);
      await expect(panel.getByTestId(button)).toBeVisible();
      await expect(panel.getByRole('link')).toHaveCount(1);
    });
  }
});

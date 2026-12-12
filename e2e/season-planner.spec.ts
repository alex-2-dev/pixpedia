import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Planificateur de saisons (lot 3c, FEATURE_SEASON_PLANNER ouvert en dev) : frise, éditeur
 * (set, thème, carte de saison, factions, liste de contrôle), validation par un admin, et le
 * panneau des factions de la page Saison (API simulée). Captures mobile et desktop.
 * Base de dev : S1 (CONSOLE WARS) importée depuis `seasons/S1-console-wars.json`.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

async function admin(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.53.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `planif_${id}`,
      email: `planif_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  await pool.query(`update users set role = 'admin' where id = $1`, [userId]);
  await staffSession(pool, page.context(), userId);
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  return userId;
}

test.beforeAll(async () => {
  await pool.query(`
    insert into feature_flags (key, enabled) values ('FEATURE_SEASON_PLANNER', true)
    on conflict (key) do update set enabled = true
  `);
  const { rows } = await pool.query(`select name from seasons where code = 'S1'`);
  expect(rows, 'S1 importée en dev (seasons/S1-console-wars.json)').toEqual([
    { name: 'CONSOLE WARS' },
  ]);
});

for (const vp of VIEWPORTS) {
  test(`planificateur (${vp.name}) : frise, éditeur, contrôle, validation`, async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(vp);
    const userId = await admin(page, baseURL!);
    try {
      await page.goto(`${ADMIN_URL}saisons`);
      const planner = page.getByTestId('season-planner');
      await expect(planner).toBeVisible();
      await expect(page.getByTestId('frise-S0')).toBeVisible();
      await expect(page.getByTestId('frise-S1')).toContainText('CONSOLE WARS');
      await page.screenshot({ path: `captures/planner-frise-${vp.name}.png`, fullPage: true });

      // Éditeur de S1 : contrôle.
      await page.getByTestId('frise-S1').getByRole('button').click();
      const editor = page.getByTestId('season-editor');
      await expect(editor).toContainText('S1 · CONSOLE WARS');
      await editor.getByRole('button', { name: /^Contrôle/ }).click();
      const checks = page.getByTestId('planner-checks');
      await expect(checks.locator('li')).toHaveCount(7);
      await expect(checks.locator('li[data-ok="true"]')).toHaveCount(5);
      await page.screenshot({ path: `captures/planner-checks-${vp.name}.png`, fullPage: true });

      // Validation par cet admin, puis retrait (la base de dev reste comme avant).
      await editor.getByRole('button', { name: 'Valider la saison' }).click();
      await expect(checks).toContainText(/Validée par planif_/);
      await expect(page.getByRole('button', { name: 'Passer « prête »' })).toBeDisabled();
      await editor.getByRole('button', { name: 'Retirer ma validation' }).click();
      await expect(checks).not.toContainText(/Validée par planif_/);

      // Set : répartition conforme, camp de chaque carte.
      await editor.getByRole('button', { name: 'Set', exact: true }).click();
      await expect(editor).toContainText('500 cartes sur 500 · conforme');
      await expect(editor.locator('table.planner-set tbody tr').first()).toBeVisible();
      await page.screenshot({ path: `captures/planner-set-${vp.name}.png` });

      // Carte de saison (Récompenses) et thème avec son aperçu.
      await editor.getByRole('button', { name: 'Récompenses' }).click();
      await expect(editor.getByTestId('season-event-card')).toContainText('CONSOLE WARS');
      await page.screenshot({ path: `captures/planner-card-${vp.name}.png` });
      await editor.getByRole('button', { name: 'Thème', exact: true }).click();
      const preview = page.getByTestId('theme-preview');
      await expect(preview).toBeVisible();
      expect(await preview.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgb(13, 15, 26)',
      );
      await preview.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `captures/planner-theme-${vp.name}.png` });

      // Factions et fronts.
      await editor.getByRole('button', { name: 'Factions' }).click();
      await expect(editor.locator('.planner-factions li')).toHaveCount(5);
      await expect(editor.getByLabel('Front de la semaine 2')).toHaveValue('sega');
      await page.screenshot({ path: `captures/planner-factions-${vp.name}.png`, fullPage: true });

      // Missions de la saison : une ligne par mission, avec son poids.
      await editor.getByRole('button', { name: 'Missions' }).click();
      await expect(page.getByTestId('mission-pool').locator('tbody tr')).toHaveCount(11);

      // Aperçu jour J : page Saison de S1 en lecture seule, avec son thème.
      // Le lien ouvre le jeu dans un nouvel onglet : on suit son adresse.
      await page.goto((await page.getByTestId('season-preview-link').getAttribute('href'))!);
      await expect(page).toHaveURL(/\/saison\?apercu=S1/);
      await expect(page.getByTestId('season-preview')).toContainText('CONSOLE WARS');
      await expect(page.getByTestId('season-factions')).toContainText('Nintendo');
      await expect(page.getByRole('button', { name: /^Rejoindre/ })).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ink')))
        .toBe('#0d0f1a');
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `captures/season-preview-${vp.name}.png` });
    } finally {
      await pool.query(`delete from season_approvals where admin_id = $1`, [userId]);
      await pool.query(`delete from users where id = $1`, [userId]);
    }
  });

  test(`page Saison (${vp.name}) : guerre des factions`, async ({ page, baseURL }) => {
    await page.setViewportSize(vp);
    const userId = await admin(page, baseURL!);
    try {
      let mine: string | null = null;
      const board = () => ({
        factions: [
          {
            slug: 'nintendo',
            name: 'Nintendo',
            color: '#e60012',
            emblem: '',
            points: 5400,
            activePlayers: 210,
            average: 25.7,
            rank: 1,
          },
          {
            slug: 'sega',
            name: 'Sega',
            color: '#1b3f8b',
            emblem: '',
            points: 2300,
            activePlayers: 95,
            average: 24.2,
            rank: 2,
          },
          {
            slug: 'playstation',
            name: 'PlayStation',
            color: '#0070d1',
            emblem: '',
            points: 4800,
            activePlayers: 230,
            average: 20.9,
            rank: 3,
          },
          {
            slug: 'xbox',
            name: 'Xbox',
            color: '#107c10',
            emblem: '',
            points: 2900,
            activePlayers: 150,
            average: 19.3,
            rank: 4,
          },
          {
            slug: 'pc',
            name: 'PC',
            color: '#9b5de5',
            emblem: '',
            points: 3100,
            activePlayers: 170,
            average: 18.2,
            rank: 5,
          },
        ],
        mine,
        front: 'sega',
        week: 2,
        canChoose: true,
        switch: {
          allowed: !switched,
          refusal: switched ? 'faction_switch_used' : null,
          lockDays: 7,
        },
      });
      let switched = false;
      await page.route('**/api/season/factions', (route) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify(board()) }),
      );
      await page.route('**/api/season/faction/switch', (route) => {
        mine = route.request().postDataJSON().slug;
        switched = true;
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ mine, previous: 'sega' }),
        });
      });
      await page.route('**/api/season/faction', (route) => {
        mine = route.request().postDataJSON().slug;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ mine }) });
      });
      await page.goto('/saison');
      const panel = page.getByTestId('season-factions');
      await expect(panel).toContainText('front Sega');
      await panel.getByRole('radio', { name: 'Sega' }).click();
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `captures/season-factions-pick-${vp.name}.png` });
      await panel.getByRole('button', { name: 'Rejoindre Sega' }).click();
      await expect(panel).toContainText('Sega · ton camp');
      await expect(panel.getByRole('radiogroup')).toHaveCount(0);
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `captures/season-factions-${vp.name}.png` });
      // Changement de camp (retours C1) : confirmation, une seule fois.
      const sw = page.getByTestId('faction-switch');
      await sw.getByRole('button', { name: 'Passer chez Xbox' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('une seule fois');
      await page.screenshot({ path: `captures/season-faction-switch-${vp.name}.png` });
      await dialog.getByRole('button', { name: 'Changer de camp' }).click();
      await expect(panel).toContainText('Xbox · ton camp');
      await expect(sw).toContainText('déjà changé de camp');
    } finally {
      await pool.query(`delete from users where id = $1`, [userId]);
    }
  });
}

test('saison jusqu’à « prête » (lot 10) : contrôle complet, deux admins, puis prête', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const before = (
    await pool.query(
      `select status, preview_validated_at, preview_validated_by from seasons where code = 'S1'`,
    )
  ).rows[0] as {
    status: string;
    preview_validated_at: Date | null;
    preview_validated_by: number | null;
  };
  const ids: number[] = [];
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    ids.push(await admin(a, baseURL!), await admin(b, baseURL!));
    const openS1 = async (page: Page) => {
      await page.goto(`${ADMIN_URL}saisons`);
      await page.getByTestId('frise-S1').getByRole('button').click();
      const editor = page.getByTestId('season-editor');
      await editor.getByRole('button', { name: /^Contrôle/ }).click();
      return editor;
    };
    const ea = await openS1(a);
    const checks = a.getByTestId('planner-checks');
    await expect(checks.locator('li').first()).toBeVisible();
    const total = await checks.locator('li').count();
    // Il reste la carte et le thème à valider en aperçu, puis les deux admins.
    await ea.getByRole('button', { name: 'Thème', exact: true }).click();
    await ea
      .getByRole('button', { name: /Valider la carte et le thème en aperçu|revalider/ })
      .click();
    await ea.getByRole('button', { name: /^Contrôle/ }).click();
    await expect(checks.locator('li[data-ok="true"]')).toHaveCount(total - 1);
    await ea.getByRole('button', { name: 'Valider la saison' }).click();
    await expect(checks).toContainText(/Validée par planif_/);
    const eb = await openS1(b);
    await eb.getByRole('button', { name: 'Valider la saison' }).click();
    const ready = b.getByRole('button', { name: 'Passer « prête »' });
    await expect(ready).toBeEnabled();
    await ready.click();
    await expect
      .poll(
        async () =>
          (await pool.query(`select status from seasons where code = 'S1'`)).rows[0].status,
      )
      .toBe('ready');
    await b.screenshot({ path: 'captures/planner-ready-desktop.png', fullPage: true });
  } finally {
    // La base de dev revient comme avant (statut et validations).
    await pool.query(
      `update seasons set status = $1, preview_validated_at = $2, preview_validated_by = $3
       where code = 'S1'`,
      [before.status, before.preview_validated_at, before.preview_validated_by],
    );
    await pool.query(`delete from season_approvals where admin_id = any($1::int[])`, [ids]);
    if (ids.length) await pool.query(`delete from users where id = any($1::int[])`, [ids]);
    await ctxA.close();
    await ctxB.close();
  }
});

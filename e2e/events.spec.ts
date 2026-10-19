import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Événements (lot 7) : planificateur du back-office, puis pages des joueurs. Captures mobile et
 * desktop. Comptes et événements de test supprimés à la fin.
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
  const username = `evt_${id}`;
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

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

for (const vp of VIEWPORTS) {
  test(`planificateur d’événements (${vp.name}) : création, matchs CSV, cartes, annonces`, async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(vp);
    const me = await player(page, baseURL!, 0);
    const { rows: meRows } = await pool.query<{ id: number }>(
      `update users set role = 'admin' where username = $1 returning id`,
      [me],
    );
    await staffSession(pool, page.context(), meRows[0]!.id);
    const year = vp.name === 'mobile' ? 2030 : 2031;
    const code = `E2E${vp.name === 'mobile' ? 'M' : 'D'}${Math.floor(Math.random() * 9000 + 1000)}`;
    await page.goto(`${ADMIN_URL}evenements`);
    const form = page.getByTestId('event-new');
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Nom (sans marque)').fill('Worlds de test');
    await form.getByLabel('Ouverture').fill(`${year}-10-25T10:00`);
    await form.getByLabel('Fermeture').fill(`${year}-11-08T22:00`);
    await form.getByRole('button', { name: 'Créer le brouillon' }).click();
    await expect(page.getByTestId('event-editor')).toContainText(code);

    await page.getByRole('button', { name: 'Compétition' }).click();
    await page
      .getByTestId('event-csv')
      .fill(
        'Quarts;2030-10-26T15:00:00Z;Rouges;Bleus;b\nFinale;2030-11-08T15:00:00Z;Verts;Jaunes;',
      );
    await page.getByTestId('event-csv-import').click();
    await page.getByTestId('event-matches-save').click();
    await expect(page.getByTestId('event-checks')).toContainText('2 matchs');

    await page.getByRole('button', { name: 'Cartes d’équipe' }).click();
    await page.getByRole('button', { name: '+ Collection' }).click();
    await page.getByRole('button', { name: '+ Équipe' }).click();
    await page.getByLabel('Équipe').fill('Rouges');
    await page
      .getByTestId('event-cards')
      .locator('input[type=file]')
      .setInputFiles({
        name: 'rouges.png',
        mimeType: 'image/png',
        buffer: Buffer.from(PNG, 'base64'),
      });
    await expect(page.getByTestId('event-cards').locator('img')).toHaveCount(1);
    await page.getByTestId('event-cards-save').click();
    await expect(page.getByTestId('event-checks')).toContainText('1/1');

    await page.getByRole('button', { name: 'Communication' }).click();
    for (const kind of ['teaser', 'launch', 'end']) {
      await page.getByRole('button', { name: '+ Annonce' }).click();
      const last = page.getByTestId('event-comms').locator('.event-ann').last();
      await last.locator('select').selectOption(kind);
      await last.locator('textarea').fill(`Annonce ${kind}`);
    }
    await page.getByRole('button', { name: 'Enregistrer les annonces' }).click();
    const checks = page.getByTestId('event-checks');
    await expect(checks.locator('li[data-ok=false]')).toHaveCount(1); // il manque les 2 validations
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/event-editor-${vp.name}.png`, fullPage: true });
    await page.getByRole('button', { name: /Valider/ }).click();
    await expect(page.getByText('Validé par : ' + me)).toBeVisible();
    await page.getByRole('button', { name: '← Frise' }).click();
    await expect(page.getByTestId(`event-row-${code}`)).toBeVisible();
    await page.screenshot({ path: `captures/event-frise-${vp.name}.png`, fullPage: true });
  });
}

for (const vp of VIEWPORTS) {
  test(`esport côté joueur (${vp.name}) : pronostic, résultat confirmé, cartes d’équipe`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    await pool.query(
      `insert into feature_flags (key, enabled) values ('FEATURE_EVENTS', true)
       on conflict (key) do update set enabled = true`,
    );
    // Deux admins (saisie et confirmation) et un joueur.
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const adminA = await player(a, baseURL!, 0);
    const ctxB = await browser.newContext();
    const b = await ctxB.newPage();
    const adminB = await player(b, baseURL!, 0);
    const { rows: admins } = await pool.query<{ id: number; username: string }>(
      `update users set role = 'admin' where username = any($1) returning id, username`,
      [[adminA, adminB]],
    );
    await staffSession(pool, ctxA, admins.find((x) => x.username === adminA)!.id);
    await staffSession(pool, ctxB, admins.find((x) => x.username === adminB)!.id);
    const ctxP = await browser.newContext({ viewport: vp });
    const p = await ctxP.newPage();
    await player(p, baseURL!, 0);

    // Événement en cours : un match demain, un match déjà commencé (pour la saisie du résultat).
    const code = `E2EP${vp.name === 'mobile' ? 'M' : 'D'}${Math.floor(Math.random() * 9000 + 1000)}`;
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const r = await a.request.post('/api/admin/events', {
      data: {
        code,
        name: 'Masters de test',
        type: 'esport',
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
    });
    expect(r.ok()).toBe(true);
    await a.request.put(`/api/admin/events/${code}/matches`, {
      data: {
        matches: [
          {
            phase: 'Demi-finale',
            startsAt: new Date(Date.now() + 120_000).toISOString(),
            teamA: 'Rouges',
            teamB: 'Bleus',
            outsider: 'b',
          },
          { phase: 'Finale', startsAt: soon, teamA: 'Verts', teamB: 'Jaunes', outsider: null },
        ],
      },
    });
    await a.request.put(`/api/admin/events/${code}/collections`, {
      data: {
        collections: [
          {
            name: 'Demi-finalistes',
            cards: ['Rouges', 'Bleus', 'Verts', 'Jaunes'].map((name) => ({
              name,
              artworkRef: null,
            })),
          },
        ],
      },
    });
    await pool.query(`update events set status = 'active' where code = $1`, [code]);

    await p.goto('/evenements');
    await p.getByTestId(`event-${code}`).click();
    const matches = p.getByTestId('event-matches').locator('li');
    await expect(matches).toHaveCount(2);
    const first = matches.first();
    await first.getByRole('button', { name: /Bleus/ }).click();
    await expect(first.getByRole('button', { name: /Bleus/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: `captures/event-esport-${vp.name}.png`, fullPage: true });

    // Le match commence (on avance son heure), résultat saisi puis confirmé par un autre admin.
    await pool.query(
      `update event_matches set starts_at = now() - interval '1 minute' where phase = 'Demi-finale'
       and event_id = (select id from events where code = $1)`,
      [code],
    );
    const id = (await (await a.request.get(`/api/admin/events/${code}`)).json()).matches[0].id;
    await a.request.post(`/api/admin/events/${code}/matches/${id}/result`, {
      data: { winner: 'b' },
    });
    await a.goto(`${ADMIN_URL}evenements?evenement=${code}`);
    await a.getByRole('button', { name: 'Résultats' }).click();
    await expect(a.getByTestId(`confirm-${id}`)).toBeVisible();
    await a.screenshot({ path: `captures/event-results-${vp.name}.png`, fullPage: true });
    const c = await b.request.post(`/api/admin/events/${code}/matches/${id}/confirm`);
    expect((await c.json()).rewarded).toBe(1);

    await p.reload();
    await expect(p.getByTestId('event-me')).toContainText('1 bon pronostic');
    await expect(p.getByTestId('event-detail').locator('.team-card:not(.is-missing)')).toHaveCount(
      3,
    );
    await expect(first.getByText('Bon pronostic !')).toBeVisible();
    await p.screenshot({ path: `captures/event-esport-after-${vp.name}.png`, fullPage: true });
    await ctxA.close();
    await ctxB.close();
    await ctxP.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`thématique et communautaire (${vp.name}) : pack du jour ouvert, jauge`, async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    await page.setViewportSize(vp);
    const me = await player(page, baseURL!, 0);
    const { rows: meRows } = await pool.query<{ id: number }>(
      `update users set role = 'admin' where username = $1 returning id`,
      [me],
    );
    await staffSession(pool, page.context(), meRows[0]!.id);
    const suffix = `${vp.name === 'mobile' ? 'M' : 'D'}${Math.floor(Math.random() * 9000 + 1000)}`;
    const create = async (code: string, type: string, name: string) => {
      const r = await page.request.post('/api/admin/events', {
        data: {
          code,
          name,
          type,
          startsAt: new Date(Date.now() - 3_600_000).toISOString(),
          endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        },
      });
      expect(r.ok()).toBe(true);
      return (await (await page.request.get(`/api/admin/events/${code}`)).json()).event.config;
    };
    const hallo = `E2EH${suffix}`;
    const cfg = await create(hallo, 'thematic', 'Halloween de test');
    await page.request.patch(`/api/admin/events/${hallo}`, {
      data: {
        config: {
          ...cfg,
          pool: { genres: [], themes: ['horror'], franchises: [], platforms: [], dailyPacks: 1 },
        },
      },
    });
    const million = `E2EC${suffix}`;
    const cfg2 = await create(million, 'community', 'Le million de test');
    await page.request.patch(`/api/admin/events/${million}`, {
      data: {
        config: {
          ...cfg2,
          goal: { metric: 'packs_opened', target: 1000, label: '1 000 packs ouverts' },
        },
      },
    });
    await pool.query(`update events set status = 'active' where code = any($1)`, [
      [hallo, million],
    ]);

    await page.goto(`/evenements/${hallo}`);
    await expect(page.getByTestId('event-pack')).toContainText('horror');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/event-thematic-${vp.name}.png`, fullPage: true });
    await page.getByTestId('event-pack-open').click();
    await expect(page).toHaveURL(/ouverture\?reprise=/);
    await page.getByTestId('reveal-all').click();
    await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'recap');
    await expect(page.getByTestId('recap-grid').locator('.op-best-card')).toHaveCount(5);
    await expect(page.getByTestId('finish-counts')).toContainText('ARÈNE');

    await page.goto(`/evenements/${million}`);
    await expect(page.getByTestId('event-goal')).toContainText('1 000 packs ouverts');
    await page.screenshot({ path: `captures/event-community-${vp.name}.png`, fullPage: true });
  });
}

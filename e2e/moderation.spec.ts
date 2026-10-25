import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ADMIN_URL, mockStaff } from './staff';

test('signaler un jeu depuis sa fiche (API de dev réelle)', async ({ page }) => {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.11.1` },
    data: {
      username: `rep_${id}`,
      email: `rep_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  // Un jeu peu connu du catalogue, pour ne pas en sortir un jeu populaire.
  const { cards } = await (await page.request.get('/api/catalogue?sort=year&pageSize=1')).json();
  await page.goto(`/carte/${cards[0].cardId}`);
  await page.getByTestId('report').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Jaquette suggestive ou choquante')).toBeVisible();
  await dialog.getByLabel('Jaquette suggestive ou choquante').check();
  await dialog.getByLabel('Précisions (facultatif)').fill('test e2e');
  await page.screenshot({ path: 'captures/report-dialog.png' });
  await dialog.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByTestId('report-done')).toContainText('Merci');
});

test('back-office : réservé aux admins, décision sur un signalement', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  let role = 'player';
  const decisions: unknown[] = [];
  await page.route('**/api/me', (route) =>
    route.fulfill(
      json({
        serverTime: new Date().toISOString(),
        id: 1,
        username: 'Modo',
        role,
        countryCode: 'FR',
        emailVerified: true,
        packsAvailable: 10,
        packsMax: 10,
        nextPackAt: null,
        pityCounter: 0,
        shards: 0,
        boundShards: 0,
        autoRecycleStarter: false,
        coins: 0,
        reducedMotion: false,
        preferences: {},
        hofSeen: true,
      }),
    ),
  );
  await page.route('**/api/admin/summary', (route) =>
    route.fulfill(json({ openReports: 1, quarantine: 867, review: { total: 1725, done: 12 } })),
  );
  let open = true;
  await page.route('**/api/admin/reports', (route) =>
    route.fulfill(
      json({
        games: open
          ? [
              {
                gameId: 42,
                name: 'Jeu douteux',
                status: 'quarantine',
                coverUrl: null,
                coverHidden: false,
                count: 3,
                reports: [
                  {
                    reason: 'cover',
                    comment: 'jaquette',
                    username: 'link',
                    createdAt: '2026-10-14T10:00:00Z',
                  },
                ],
              },
            ]
          : [],
      }),
    ),
  );
  await page.route('**/api/admin/games/42/decision', async (route) => {
    decisions.push(route.request().postDataJSON());
    open = false;
    await route.fulfill(json({ status: 'quarantine', coverHidden: true }));
  });

  // Lien vers le dashboard dans le jeu : pour l'équipe seulement (commit 1aa8082).
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  role = 'admin';
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(1);
  // Dashboard sans session : écran de connexion.
  await page.goto(`${ADMIN_URL}moderation`);
  await expect(page.getByTestId('admin-login')).toBeVisible();

  await mockStaff(page);
  await page.goto(`${ADMIN_URL}moderation`);
  await expect(page.getByRole('heading', { name: 'Modération' })).toBeVisible();
  await expect(page.getByTestId('report-42')).toContainText('3 signalements');
  await page.screenshot({ path: 'captures/admin-reports.png' });
  await page.getByTestId('report-42').getByRole('button', { name: 'Masquer la jaquette' }).click();
  await expect(page.getByText('Aucun signalement en attente.')).toBeVisible();
  expect(decisions).toEqual([{ action: 'hide_cover' }]);
});

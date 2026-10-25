import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ECONOMY_DEFAULTS, ECONOMY_KEYS } from '../packages/shared/src/economy';
import { FEATURE_FLAGS, FEATURE_FLAG_KEYS } from '../packages/shared/src/flags';
import { ADMIN_URL, mockStaff } from './staff';

/**
 * Socle des lots : vérification de l'email (inscription réelle, drapeau et envoi simulés) et
 * onglet « Lots et réglages » du back-office (API simulée). Captures mobile et desktop.
 */
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

async function register(page: Page) {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.21.${Math.floor(Math.random() * 250)}`,
    },
    data: {
      username: `socle_${id}`,
      email: `socle_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
}

/** Drapeaux simulés : seule la vérification d'email est ouverte. */
async function flags(page: Page, open: Record<string, boolean>) {
  await page.route('**/api/flags', async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill(json({ flags: { ...real.flags, ...open } }));
  });
}

for (const vp of VIEWPORTS) {
  test(`email (${vp.name}) : encart, renvoi du lien et page de confirmation`, async ({ page }) => {
    await page.setViewportSize(vp);
    await register(page);
    let resent = 0;
    await page.route('**/api/me/email-verification', (route) => {
      resent++;
      return route.fulfill(json({ sent: true }));
    });

    // Lot coupé : aucun encart.
    await page.goto('/');
    await expect(page.getByTestId('packs-pill')).toBeVisible();
    await expect(page.getByTestId('email-banner')).toHaveCount(0);

    await flags(page, { FEATURE_EMAIL_VERIFICATION: true });
    await page.goto('/');
    const banner = page.getByTestId('email-banner');
    await expect(banner).toContainText('Confirme ton adresse email');
    await page.screenshot({ path: `captures/email-banner-${vp.name}.png` });
    await banner.getByRole('button', { name: 'Renvoyer le lien' }).click();
    await expect(banner).toContainText('Nouveau lien envoyé');
    expect(resent).toBe(1);

    await page.route('**/api/auth/verify-email', (route) => {
      const { token } = route.request().postDataJSON();
      return route.fulfill(
        token === 'jeton-valide-de-test-0123456789'
          ? json({ verified: true })
          : json({ error: 'invalid_token' }, 400),
      );
    });
    await page.goto('/verifier-email?jeton=jeton-valide-de-test-0123456789');
    await expect(page.getByTestId('email-verified')).toBeVisible();
    await page.screenshot({ path: `captures/email-verified-${vp.name}.png` });

    await page.goto('/verifier-email?jeton=jeton-perime-de-test-0123456789');
    await expect(page.getByText('Ce lien n’est plus valable')).toBeVisible();
    await page.screenshot({ path: `captures/email-invalid-${vp.name}.png` });
  });

  test(`back-office (${vp.name}) : lots et réglages`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.route('**/api/me', (route) =>
      route.fulfill(
        json({
          serverTime: new Date().toISOString(),
          id: 1,
          username: 'Modo',
          role: 'admin',
          countryCode: 'FR',
          emailVerified: true,
          packsAvailable: 10,
          packsMax: 10,
          nextPackAt: null,
          pityCounter: 0,
          shards: 120,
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
      route.fulfill(json({ openReports: 0, quarantine: 8, review: { total: 1725, done: 1725 } })),
    );
    const state: Record<string, boolean> = { FEATURE_SEASONS: false, FEATURE_ECONOMY: true };
    const puts: unknown[] = [];
    await page.route('**/api/admin/flags', (route) =>
      route.fulfill(
        json({
          flags: FEATURE_FLAG_KEYS.map((key) => ({
            key,
            label: FEATURE_FLAGS[key],
            enabled: state[key] ?? false,
            updatedAt: state[key] !== undefined ? '2026-10-15T09:30:00Z' : null,
            updatedBy: state[key] !== undefined ? 'Modo' : null,
          })),
        }),
      ),
    );
    await page.route('**/api/admin/economy', (route) =>
      route.fulfill(
        json({
          seasonId: null,
          entries: ECONOMY_KEYS.map((key) => ({
            key,
            value: key === 'recycle.weeklyCap' ? 800 : ECONOMY_DEFAULTS[key],
            source: key === 'recycle.weeklyCap' ? 'global' : 'default',
          })),
        }),
      ),
    );
    await page.route('**/api/admin/flags/*', async (route) => {
      const key = route.request().url().split('/').pop()!;
      const body = route.request().postDataJSON();
      puts.push({ key, ...body });
      state[key] = body.enabled;
      await route.fulfill(json({ key, enabled: body.enabled }));
    });
    await page.route('**/api/admin/jobs', (route) =>
      route.fulfill(
        json({
          runs: [
            {
              id: 2,
              job: 'igdb-sync',
              status: 'ok',
              dryRun: false,
              startedAt: '2026-10-15T04:00:02Z',
              finishedAt: '2026-10-15T04:03:40Z',
              error: null,
            },
            {
              id: 1,
              job: 'igdb-sync',
              status: 'skipped',
              dryRun: false,
              startedAt: '2026-10-14T10:29:00Z',
              finishedAt: '2026-10-14T10:29:00Z',
              error: null,
            },
          ],
        }),
      ),
    );

    // Bloc « maintenance et version » de la page Configuration (partie B).
    await page.route('**/api/admin/config/site', (route) =>
      route.fulfill(
        json({
          maintenance: { enabled: false, message: '' },
          version: { app: 'e2e', node: 'v22', startedAt: '2026-10-25T08:00:00Z' },
        }),
      ),
    );
    page.on('dialog', (d) => void d.accept());
    await mockStaff(page);
    await page.goto(`${ADMIN_URL}configuration`);
    const seasons = page.getByTestId('flag-FEATURE_SEASONS');
    // Lots et tâches planifiées (les réglages d'économie ont leur page Économie).
    await expect(seasons).toBeVisible();
    // Le tableau des réglages défile dans son cadre, jamais la page.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await expect(seasons.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await page.screenshot({ path: `captures/admin-settings-${vp.name}.png`, fullPage: true });
    await seasons.getByRole('switch').click();
    await expect(seasons.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(puts).toEqual([{ key: 'FEATURE_SEASONS', enabled: true }]);
  });
}

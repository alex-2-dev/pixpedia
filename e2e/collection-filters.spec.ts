import { expect, test } from '@playwright/test';

test('les filtres du Codex se restaurent depuis l’URL puis depuis le profil', async ({ page }) => {
  let savedFilters: Record<string, unknown> = { sort: 'recent' };
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  await page.route('**/api/me', (route) =>
    route.fulfill(
      json({
        id: 7,
        username: 'FilterTest',
        countryCode: 'FR',
        emailVerified: true,
        packsAvailable: 10,
        packsMax: 10,
        nextPackAt: null,
        pityCounter: 0,
        shards: 0,
        coins: 0,
        reducedMotion: false,
        collectionFilters: savedFilters,
        hofSeen: true,
      }),
    ),
  );
  await page.route('**/api/me/collection-filters', async (route) => {
    savedFilters = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill(json(savedFilters));
  });
  await page.route('**/api/collection/duplicates', (route) =>
    route.fulfill(json({ copies: 0, shards: 0 })),
  );
  await page.route(/\/api\/collection(?:\?.*)?$/, (route) =>
    route.fulfill(json({ page: 1, pageSize: 40, total: 0, cards: [] })),
  );

  await page.goto('/codex?finish=holo&sort=rarity');
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible();
  await expect(page.getByLabel('Finition')).toHaveValue('holo');
  await expect(page.getByLabel('Tri')).toHaveValue('rarity');

  const initialSave = page.waitForResponse(
    (response) =>
      response.url().includes('/api/me/collection-filters') &&
      response.request().method() === 'PATCH' &&
      response.request().postDataJSON().finish === 'holo',
  );
  await initialSave;
  const arenaSave = page.waitForResponse(
    (response) =>
      response.url().includes('/api/me/collection-filters') &&
      response.request().method() === 'PATCH' &&
      response.request().postDataJSON().finish === 'arena',
  );
  await page.getByLabel('Finition').selectOption('arena');
  await expect.poll(() => new URL(page.url()).searchParams.get('finish')).toBe('arena');
  expect((await arenaSave).status()).toBe(200);

  await page.goto('/codex');
  await expect(page.getByLabel('Finition')).toHaveValue('arena');
  await expect(page.getByLabel('Tri')).toHaveValue('rarity');
});
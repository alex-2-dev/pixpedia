import { expect, test } from '@playwright/test';

/**
 * Écran des doublons (API simulée : la logique serveur est couverte par les tests d'intégration).
 * Résumé du Codex, filtre par rareté, confirmation obligatoire avec récapitulatif.
 */
const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
});
const ITEMS = [
  {
    cardId: 1,
    name: 'Brick Valley',
    rarity: 'starter',
    finish: 'normal',
    isBound: false,
    quantity: 2,
    value: 2,
    currency: 'shards',
  },
  {
    cardId: 2,
    name: 'Rally Sprint',
    rarity: 'bonus',
    finish: 'holo',
    isBound: false,
    quantity: 1,
    value: 3,
    currency: 'shards',
  },
  {
    cardId: 3,
    name: 'Nebula Drift',
    rarity: 'boss',
    finish: 'normal',
    isBound: true,
    quantity: 1,
    value: 40,
    currency: 'bound_shards',
  },
];

test('doublons : résumé, filtre par rareté, confirmation puis transformation', async ({ page }) => {
  let shards = 0;
  const recycled: unknown[] = [];
  await page.route('**/api/me', (route) =>
    route.fulfill(
      json({
        serverTime: new Date().toISOString(),
        id: 7,
        username: 'DupTest',
        countryCode: 'FR',
        emailVerified: true,
        packsAvailable: 10,
        packsMax: 10,
        nextPackAt: null,
        pityCounter: 0,
        shards,
        boundShards: 0,
        autoRecycleStarter: false,
        coins: 0,
        reducedMotion: false,
        preferences: {},
        hofSeen: true,
      }),
    ),
  );
  await page.route(/\/api\/collection\/duplicates(\?.*)?$/, (route) => {
    const rarity = new URL(route.request().url()).searchParams.get('rarity');
    const items = recycled.length
      ? []
      : ITEMS.filter((i) => !rarity || rarity.split(',').includes(i.rarity));
    const sum = (c: string) =>
      items.filter((i) => i.currency === c).reduce((a, i) => a + i.value, 0);
    return route.fulfill(
      json({
        items,
        copies: items.reduce((a, i) => a + i.quantity, 0),
        shards: sum('shards'),
        boundShards: sum('bound_shards'),
      }),
    );
  });
  await page.route('**/api/cards/recycle-duplicates', async (route) => {
    recycled.push(route.request().postDataJSON());
    shards = 2;
    await route.fulfill(
      json({
        copies: 2,
        shardsGained: 2,
        boundShardsGained: 0,
        shards: 2,
        boundShards: 0,
        replayed: false,
      }),
    );
  });
  await page.route(/\/api\/collection\?/, (route) =>
    route.fulfill(json({ page: 1, pageSize: 40, total: 0, cards: [] })),
  );

  await page.goto('/codex');
  await expect(page.getByTestId('duplicates-summary')).toContainText(
    '4 doublons · 5 éclats possibles · 40 éclats liés',
  );
  await page.getByRole('link', { name: 'Gérer les doublons' }).click();
  await expect(page.getByRole('heading', { name: 'Doublons' })).toBeVisible();

  await page
    .getByRole('group', { name: 'Rareté' })
    .getByRole('button', { name: 'Starter', exact: true })
    .click();
  await expect(page.getByTestId('duplicates-total')).toContainText(
    '2 doublons · 2 éclats possibles',
  );
  await page.getByRole('button', { name: /Garder 1 exemplaire de chaque/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Transformer les doublons ?' });
  await expect(dialog).toContainText('Starter : 2 doublons');
  await expect(dialog).toContainText('Gain : 2 éclats');
  await page.screenshot({ path: 'captures/duplicates-confirm.png' });

  // Échap annule : rien n'est envoyé.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(recycled).toHaveLength(0);

  await page.getByRole('button', { name: /Garder 1 exemplaire de chaque/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Transformer', exact: true }).click();
  await expect(page.getByRole('status').first()).toContainText(
    '2 doublons transformés : +2 éclats',
  );
  expect(recycled).toEqual([{ idempotencyKey: expect.any(String), rarities: ['starter'] }]);
  await expect(page.getByText('Aucun doublon à transformer.')).toBeVisible();
});

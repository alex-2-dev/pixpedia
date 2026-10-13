import { expect, test } from '@playwright/test';

/** Tri et filtres du Codex : URL > profil > défauts, rafraîchissement et « Réinitialiser » (API simulée). */
test('les filtres du Codex survivent au rafraîchissement, au profil et se réinitialisent', async ({
  page,
}) => {
  let saved: Record<string, unknown> | undefined;
  const queries: string[] = [];
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  await page.route('**/api/me', (route) =>
    route.fulfill(
      json({
        serverTime: new Date().toISOString(),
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
        preferences: saved ? { lists: { codex: saved } } : {},
        hofSeen: true,
      }),
    ),
  );
  await page.route('**/api/me/preferences/lists/codex', async (route) => {
    const method = route.request().method();
    saved =
      method === 'PUT' ? (route.request().postDataJSON() as Record<string, unknown>) : undefined;
    await route.fulfill(method === 'PUT' ? json(saved) : { status: 204 });
  });
  await page.route('**/api/collection/duplicates', (route) =>
    route.fulfill(json({ items: [], copies: 0, shards: 0 })),
  );
  await page.route(/\/api\/collection\?/, (route) => {
    queries.push(new URL(route.request().url()).search);
    return route.fulfill(json({ page: 1, pageSize: 40, total: 0, cards: [] }));
  });
  const chip = (group: string, name: string) =>
    page.getByRole('group', { name: group }).getByRole('button', { name, exact: true });

  // Lien partagé : la vue s'ouvre avec ses filtres.
  await page.goto('/codex?finish=holo&sort=rarity&dir=asc');
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible();
  await expect(chip('Finition', 'Holo')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Tri')).toHaveValue('rarity');
  await expect(page.getByRole('button', { name: 'Ordre croissant' })).toBeVisible();
  await expect.poll(() => queries.at(-1)).toContain('finish=holo');

  // Un choix du joueur : URL réécrite et préférence enregistrée.
  const put = page.waitForRequest(
    (r) => r.url().endsWith('/api/me/preferences/lists/codex') && r.method() === 'PUT',
  );
  await chip('Rareté', 'Boss').click();
  await page.getByLabel('Doublons seulement').click();
  await expect(page.getByLabel('Doublons seulement')).toBeChecked();
  await expect.poll(() => new URL(page.url()).searchParams.get('rarity')).toBe('boss');
  await expect.poll(() => new URL(page.url()).searchParams.get('dupes')).toBe('1');
  expect((await put).postDataJSON()).toMatchObject({ finish: ['holo'], rarity: ['boss'] });
  await expect.poll(() => saved).toMatchObject({ rarity: ['boss'], dupes: true });

  // Rafraîchissement : rien n'est perdu.
  await page.reload();
  await expect(chip('Rareté', 'Boss')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Doublons seulement')).toBeChecked();

  // Sans paramètres (autre appareil, nouvel onglet) : les préférences du profil s'appliquent.
  await page.goto('/codex');
  await expect(chip('Finition', 'Holo')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Tri')).toHaveValue('rarity');
  await expect.poll(() => new URL(page.url()).searchParams.get('finish')).toBe('holo');

  // Réinitialiser : valeurs par défaut et préférence effacée.
  await page.getByRole('button', { name: 'Réinitialiser' }).click();
  await expect(page.getByLabel('Tri')).toHaveValue('recent');
  await expect(chip('Finition', 'Holo')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await expect.poll(() => saved).toBeUndefined();
  await page.screenshot({ path: 'captures/codex-filters.png' });
});

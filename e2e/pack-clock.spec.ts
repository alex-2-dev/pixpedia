import { expect, test, type Page } from '@playwright/test';

/**
 * Stock de packs : quand le décompte arrive à 0, le front redemande le stock au serveur et met
 * le compteur à jour sans recharger la page (spec §8.2). API simulée, horloge du navigateur aussi.
 */
const SERVER_START = Date.parse('2026-10-14T10:00:00Z');
const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

function me(serverTime: number, packsAvailable: number, nextPackAt: number | null) {
  return {
    serverTime: new Date(serverTime).toISOString(),
    id: 7,
    username: 'ClockTest',
    countryCode: 'FR',
    emailVerified: true,
    packsAvailable,
    packsMax: 10,
    nextPackAt: nextPackAt === null ? null : new Date(nextPackAt).toISOString(),
    pityCounter: 0,
    shards: 0,
    coins: 0,
    reducedMotion: false,
    preferences: {},
    boundShards: 0,
    autoRecycleStarter: false,
    hofSeen: true,
  };
}

/**
 * Serveur simulé : 0 pack, le prochain arrive 5 s après le début. `skewMs` : avance de l'horloge
 * du téléphone sur celle du serveur.
 */
async function setup(page: Page, skewMs: number) {
  const calls: number[] = [];
  await page.clock.install({ time: SERVER_START + skewMs });
  await page.route('**/api/me', async (route) => {
    // Côté serveur, l'heure réelle est celle du navigateur simulé moins son avance.
    const at = await page.evaluate(() => Date.now()).catch(() => SERVER_START);
    const server = at - skewMs;
    calls.push(server);
    const arrived = server >= SERVER_START + 5000;
    await route.fulfill(
      json(
        me(server, arrived ? 1 : 0, arrived ? SERVER_START + 5000 + 300_000 : SERVER_START + 5000),
      ),
    );
  });
  await page.route('**/api/packs', (route) =>
    route.fulfill(
      json({
        packs: [
          {
            id: 1,
            code: 'standard',
            name: 'Pack standard',
            cost: 0,
            odds: [],
            finishOdds: { holo: 0.05, fullart: 0.01 },
            bindsCards: false,
          },
        ],
        extraStandardPackShards: 50,
      }),
    ),
  );
  await page.route('**/api/openings/pending', (route) => route.fulfill(json({ openings: [] })));
  await page.route('**/api/drops/hof**', (route) => route.fulfill(json({ drops: [] })));
  return calls;
}

test('le timer arrive à 0 : le compteur passe à 1 sans recharger, avec un toast', async ({
  page,
}) => {
  await setup(page, 0);
  await page.goto('/');
  await expect(page.getByTestId('stock')).toHaveText('0');
  await expect(page.getByTestId('next-pack')).toHaveText(/^0:0[1-5]$/);
  await page.clock.runFor(6000);
  await expect(page.getByTestId('stock')).toHaveText('1');
  await expect(page.getByTestId('packs-pill')).toHaveText('1/10');
  await expect(page.getByTestId('pack-toast')).toHaveText('+1 pack');
  await expect(page.getByTestId('next-pack')).toHaveText(/^(5:00|4:5\d)$/);
  await page.screenshot({ path: 'captures/pack-clock-arrived.png' });
});

test('téléphone en avance de 30 s : le décompte suit l’heure du serveur', async ({ page }) => {
  const calls = await setup(page, 30_000);
  await page.goto('/');
  // Sans correction, le téléphone croirait le pack déjà arrivé (« Arrivée… »).
  await expect(page.getByTestId('next-pack')).toHaveText(/0:0[45]/);
  await page.clock.runFor(6000);
  await expect(page.getByTestId('stock')).toHaveText('1');
  // Pas de rafale de requêtes : quelques lectures du stock seulement.
  expect(calls.length).toBeLessThan(8);
});

test('retour dans l’onglet : le stock est resynchronisé', async ({ page }) => {
  await setup(page, 0);
  await page.goto('/');
  await expect(page.getByTestId('stock')).toHaveText('0');
  // Onglet en arrière-plan (les minuteries sont gelées), le temps passe côté serveur.
  await page.clock.pauseAt(SERVER_START + 60_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByTestId('stock')).toHaveText('1');
});

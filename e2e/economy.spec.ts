import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Économie (lot 2) sur l'API de dev réelle : FEATURE_ECONOMY ouvert le temps de ce fichier
 * (les tests tournent un par un). Captures mobile et desktop des nouveaux écrans.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);

const setFlag = (enabled: boolean) =>
  pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_ECONOMY', $1)
     on conflict (key) do update set enabled = excluded.enabled`,
    [enabled],
  );

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await setFlag(true);
  // Cache des réglages de l'API : 5 s au plus.
  await expect
    .poll(async () => (await (await request.get('/api/flags')).json()).flags.FEATURE_ECONOMY, {
      timeout: 15_000,
    })
    .toBe(true);
});

test.afterAll(async () => {
  await setFlag(false);
  await pool.end();
});

async function register(page: Page) {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.41.${Math.floor(Math.random() * 250)}`,
    },
    data: {
      username: `eco_${id}`,
      email: `eco_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  return (await res.json()).user.id as number;
}

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const vp of VIEWPORTS) {
  test(`accueil d’un nouveau joueur : franchise, missions, connexion (${vp.name})`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    await register(page);
    await page.goto('/');
    await expect(page.getByTestId('daily-reward')).toContainText('+30 éclats de connexion');
    const picker = page.getByTestId('franchise-picker');
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('button')).toHaveCount(8);
    // Jaquettes en chargement différé : attendre qu'elles soient là avant la capture.
    await expect
      .poll(() =>
        picker
          .locator('img')
          .evaluateAll((imgs) =>
            imgs.every(
              (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0,
            ),
          ),
      )
      .toBe(true);
    await page.screenshot({ path: `captures/eco-franchise-${vp.name}.png`, fullPage: true });

    await picker.getByRole('button', { name: 'Mario' }).click();
    await expect(page.getByTestId('first-week')).toContainText('Ta franchise · Mario');
    // Missions : bouton « Missions 0/7 » en haut à droite, liste dans le menu flottant.
    await expect(page.getByTestId('quick-missions')).toContainText('0/7');
    await page.getByTestId('quick-missions').click();
    const missions = page.getByTestId('missions');
    await expect(missions).toContainText('Découverte');
    await expect(missions.getByRole('progressbar')).toHaveCount(7);
    await page.screenshot({ path: `captures/eco-missions-${vp.name}.png`, fullPage: true });
  });

  test(`forge, liste de souhaits, doublons et boutique (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const userId = await register(page);
    // Un premier pack, révélé : des cartes découvertes.
    const opened = await page.request.post('/api/packs/open', {
      data: { packTypeId: 1, idempotencyKey: randomUUID() },
    });
    const { openingId } = await opened.json();
    const all = await page.request.post(`/api/packs/openings/${openingId}/reveal-all`);
    const cards: { cardId: number; name: string }[] = (await all.json()).cards;
    const card = cards[0]!;
    await pool.query('update users set shards = 5000 where id = $1', [userId]);

    await page.goto(`/carte/${card.cardId}`);
    const forge = page.getByTestId('forge');
    await expect(forge).toContainText('Forge');
    await forge.getByRole('button', { name: 'Ajouter aux souhaits' }).click();
    await expect(forge.getByRole('button', { name: 'Retirer des souhaits' })).toBeVisible();
    await forge.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/eco-forge-${vp.name}.png`, fullPage: true });
    page.once('dialog', (d) => void d.accept());
    await forge.getByRole('button', { name: 'Fabriquer' }).click();
    await expect(forge).toContainText('Carte fabriquée');

    await page.goto('/');
    await expect(page.getByTestId('wishlist')).toContainText(card.name);
    await page.getByTestId('wishlist').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/eco-wishlist-${vp.name}.png` });

    await page.goto('/codex/doublons');
    await expect(page.getByTestId('recycle-gauge')).toContainText('/ 700 éclats');
    await page.screenshot({ path: `captures/eco-recycle-${vp.name}.png` });

    await page.goto('/boutique');
    await expect(page.getByTestId('shop-week')).toContainText('0/10 packs cette semaine');
    await page.screenshot({ path: `captures/eco-shop-${vp.name}.png` });
  });
}

import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Économie (lot 2) sur l'API de dev réelle : FEATURE_ECONOMY ouvert le temps de ce fichier
 * (les tests tournent un par un). Captures mobile et desktop des nouveaux écrans.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);

// Lot 2, et les lots des retours du 31/10 testés ici (forge, franchise favorite).
const FLAGS = [
  'FEATURE_ECONOMY',
  'FEATURE_FORGE_ANY',
  'FEATURE_FAVORITE_BOOST',
  'FEATURE_FORGE_PAGE',
];
const setFlag = (enabled: boolean) =>
  pool.query(
    `insert into feature_flags (key, enabled) select unnest($1::text[]), $2
     on conflict (key) do update set enabled = excluded.enabled`,
    [FLAGS, enabled],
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
    const userId = await register(page);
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

    // Franchise favorite depuis le profil (retours du 31/10) : libre la 1re semaine, badge.
    await page.goto('/profil');
    const fav = page.getByTestId('favorite-picker');
    await expect(fav.getByTestId('favorite-mario')).toHaveAttribute('aria-pressed', 'true');
    await fav.getByTestId('favorite-the-legend-of-zelda').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Changer' }).click();
    await expect(fav.getByTestId('favorite-the-legend-of-zelda')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await fav.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/eco-favorite-${vp.name}.png` });
    const { rows } = await pool.query<{ username: string }>(
      'select username from users where id = $1',
      [userId],
    );
    await page.goto(`/joueur/${rows[0]!.username}`);
    await expect(page.getByTestId('profile-fan')).toHaveText('★ Fan de Zelda');
    await page.getByTestId('profile-fan').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/eco-fan-badge-${vp.name}.png` });
    // Après la 1re semaine : un changement, puis bloqué jusqu'à la saison suivante.
    await pool.query("update users set created_at = now() - interval '10 days' where id = $1", [
      userId,
    ]);
    await page.goto('/profil');
    await fav.getByTestId('favorite-mario').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Changer' }).click();
    await expect(fav).toContainText('Déjà changée cette saison');
    await expect(fav.getByTestId('favorite-the-legend-of-zelda')).toBeDisabled();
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
    // Écran de la forge (retour #17) : coût détaillé, puis animation et carte forgée.
    await forge.getByTestId('forge-open').click();
    const screen = page.getByTestId('forge-screen');
    await expect(screen).toBeVisible();
    await expect(screen).toContainText('Coût');
    await page.screenshot({ path: `captures/eco-forge-screen-${vp.name}.png` });
    await screen.getByTestId('forge-go').click();
    await expect(screen).toHaveAttribute('data-phase', 'forging');
    await page.waitForTimeout(1150);
    await page.screenshot({ path: `captures/eco-forge-strike-${vp.name}.png` });
    await expect(screen).toHaveAttribute('data-phase', 'done', { timeout: 5000 });
    await expect(screen).toContainText('Carte forgée !');
    await page.screenshot({ path: `captures/eco-forge-done-${vp.name}.png` });
    await screen.getByRole('button', { name: 'Voir ma carte' }).click();
    await expect(screen).toBeHidden();

    // Une carte jamais tirée se forge aussi, au double, et va dans la liste de souhaits.
    const { rows: never } = await pool.query<{ id: number }>(
      `select c.id from cards c join games g on g.id = c.game_id
       where c.rarity = 'combo' and g.status = 'eligible'
         and not exists (select 1 from user_cards u where u.user_id = $1 and u.card_id = c.id)
       limit 1`,
      [userId],
    );
    await page.goto(`/carte/${never[0]!.id}`);
    await expect(page.getByTestId('forge')).toContainText('jamais tirée : × 2');
    await page.getByTestId('forge-open').click();
    await expect(page.getByTestId('forge-screen')).toContainText('Jamais tirée');
    await page.screenshot({ path: `captures/eco-forge-x2-${vp.name}.png` });
    await page.getByRole('button', { name: 'Annuler' }).click();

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

  test(`page Forge (01/11, ${vp.name}) : forge mystère d'un Hall of Fame`, async ({ page }) => {
    await page.setViewportSize(vp);
    const userId = await register(page);
    await pool.query('update users set shards = 7000 where id = $1', [userId]);
    await page.goto('/forge');
    await expect(page.getByTestId('forge-page')).toBeVisible();
    await expect(page.getByTestId('forge-mystery')).toContainText('Un Hall of Fame au hasard');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/forge-page-${vp.name}.png`, fullPage: true });
    await page.getByTestId('forge-mystery-go').click();
    const screen = page.getByTestId('forge-screen');
    await expect(screen).toContainText('Forge mystère');
    await screen.getByTestId('forge-go').click();
    await expect(screen).toHaveAttribute('data-phase', 'done', { timeout: 8000 });
    await page.screenshot({ path: `captures/forge-mystery-done-${vp.name}.png` });
    await screen.getByRole('button', { name: 'Voir ma carte' }).click();
    await expect(page.getByTestId('forge-recent')).toBeVisible();
    await expect(page.getByTestId('forge-mystery-go')).toHaveText('Déjà forgé cette saison');
  });
}

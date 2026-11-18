import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Saisons (lot 3a) sur l'API de dev réelle, avec la saison S0 créée par
 * `pnpm worker:season create S0 …` : page Saison, pack de saison, Édition Saison et dos BIOS.
 * FEATURE_SEASONS ouvert le temps de ce fichier. Captures mobile et desktop.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);

const setFlags = (enabled: boolean) =>
  pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_SEASONS', $1), ('FEATURE_ECONOMY', $1)
     on conflict (key) do update set enabled = excluded.enabled`,
    [enabled],
  );

test.describe.configure({ mode: 'serial' });

let seasonId = 0;

test.beforeAll(async ({ request }) => {
  const { rows } = await pool.query(
    `select id from seasons where status in ('scheduled', 'active') and starts_at <= now() and ends_at > now()`,
  );
  test.skip(!rows.length, 'Pas de saison en cours dans la base de dev');
  seasonId = rows[0].id;
  await setFlags(true);
  await expect
    .poll(async () => (await (await request.get('/api/flags')).json()).flags.FEATURE_SEASONS, {
      timeout: 15_000,
    })
    .toBe(true);
});

test.afterAll(async () => {
  await pool.end();
});

async function register(page: Page) {
  const id = randomUUID().slice(0, 8);
  // Une adresse par joueur : la limite d'ouvertures (30 par minute) est comptée par IP.
  const ip = `10.${Math.floor(Math.random() * 250)}.43.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `saison_${id}`,
      email: `saison_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  return (await res.json()).user.id as number;
}

/** Jaquettes visibles à l'écran chargées (les autres sont en chargement différé). */
const imagesLoaded = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(
      () =>
        page.locator('img').evaluateAll((imgs) =>
          imgs.every((i) => {
            const img = i as HTMLImageElement;
            const r = img.getBoundingClientRect();
            const onScreen = r.height > 0 && r.top < window.innerHeight && r.bottom > 0;
            return !onScreen || (img.complete && img.naturalWidth > 0);
          }),
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
};

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const vp of VIEWPORTS) {
  test(`page Saison : packs du jour, passe, set (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const userId = await register(page);
    // Joueur avancé : palier 5, jetons et Pixels, 24 cartes du set.
    // XP cohérente avec le barème de la saison (palier 5, à mi-chemin du 6e).
    const { rows: eco } = await pool.query(
      `select value from economy_config where season_id = $1 and key = 'pass.xpPerTier'`,
      [seasonId],
    );
    const perTier = Number(eco[0]?.value ?? 140);
    await pool.query(
      `insert into user_seasons (user_id, season_id, xp, tier, tokens, pixels, bonus_packs)
       values ($1, $2, $3, 5, 340, 420, 1)`,
      [userId, seasonId, 5 * perTier + Math.floor(perTier / 2)],
    );
    await pool.query(
      `insert into user_cards (user_id, card_id, finish, is_bound, season_id)
       select $1, card_id, 'normal', true, $2 from season_cards where season_id = $2 and number <= 24`,
      [userId, seasonId],
    );
    await page.goto('/saison');
    const pass = page.getByTestId('season-pass');
    await expect(pass).toContainText('PALIER 5 / 40');
    // Retour #23 : Pixels avec leur boutique, jetons juste avant le set.
    await expect(page.getByTestId('season-pixels')).toContainText('PIXELS 420');
    await expect(page.getByTestId('season-tokens')).toContainText('JETONS 340');
    await expect(page.getByTestId('season-pass-bonus')).toHaveCount(0);
    await expect(page.getByTestId('season-stock')).toContainText('DE SAISON');
    await expect(page.locator('[data-edition="season"]').first()).toBeVisible();
    // Onglet « Saison » à la place de « Sets » sur mobile.
    if (vp.name === 'mobile') {
      await expect(page.getByTestId('tabbar')).toContainText('Saison');
      await expect(page.getByTestId('tabbar')).not.toContainText('Sets');
    }
    await imagesLoaded(page);
    await page.screenshot({ path: `captures/season-page-${vp.name}.png` });
    const set = page.locator('.season-cards');
    await set.scrollIntoViewIfNeeded();
    await imagesLoaded(page);
    await page.screenshot({ path: `captures/season-set-${vp.name}.png` });
    await page.evaluate(() => window.scrollTo(0, 0));

    // Pack de saison : visuel PRESS START, puis Édition Saison à la révélation.
    await page.getByTestId('season-open').click();
    await expect(page.getByTestId('season-pack').first()).toBeVisible();
    await page.screenshot({ path: `captures/season-pack-${vp.name}.png` });
    await page.getByTestId('tear').click();
    await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'reveal', {
      timeout: 15_000,
    });
  });

  test(`retour #20 : packs bonus après le dernier palier (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const userId = await register(page);
    const { rows: eco } = await pool.query(
      `select value from economy_config where season_id = $1 and key = 'pass.xpPerTier'`,
      [seasonId],
    );
    const perTier = Number(eco[0]?.value ?? 140);
    // Palier 40 et 650 XP de plus : 2 packs bonus sur 10, le 3e dans 250 XP.
    await pool.query(
      `insert into user_seasons (user_id, season_id, xp, tier, overflow_packs)
       values ($1, $2, $3, 40, 2)`,
      [userId, seasonId, 40 * perTier + 650],
    );
    await page.goto('/saison');
    const bonus = page.getByTestId('season-pass-bonus');
    await expect(bonus).toContainText('PACKS BONUS 2 / 10');
    await expect(bonus).toContainText('PROCHAIN DANS 250 XP');
    await bonus.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `captures/season-pass-bonus-${vp.name}.png` });
    await pool.query(`update user_seasons set xp = $1, overflow_packs = 10 where user_id = $2`, [
      40 * perTier + 5000,
      userId,
    ]);
    await page.reload();
    await expect(bonus).toContainText('PACKS BONUS 10 / 10');
    await expect(bonus).toContainText('TOUS GAGNÉS');
  });

  test(`Édition Saison et dos BIOS (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto('/galerie');
    for (const n of [0, 1]) {
      const item = page.getByTestId(`gallery-ÉDITION SAISON ${n}`);
      await item.scrollIntoViewIfNeeded();
      await expect(item.getByTestId('season-banner')).toContainText(`ÉDITION SAISON ${n}`);
      await expect(item.locator('[data-back="season"]')).toContainText('CARTES ......... 328');
      await page.evaluate(() => document.fonts.ready);
      await item.screenshot({ path: `captures/season-edition-s${n}-${vp.name}.png` });
    }
  });
}

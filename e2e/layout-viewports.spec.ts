import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/** Accueil, fiche carte et ouverture sur iPhone SE, iPhone 14 et desktop (points 8.1 à 8.4). */
const VIEWPORTS = [
  { name: 'se', width: 375, height: 667 },
  { name: 'iphone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
];

async function fullyVisible(page: Page, testId: string) {
  const box = (await page.getByTestId(testId).boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
}

async function noHorizontalScroll(page: Page, selector = 'html') {
  const overflow = await page
    .locator(selector)
    .first()
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function login(page: Page) {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.8.${Math.floor(Math.random() * 250)}`,
    },
    data: {
      username: `vp_${id}`,
      email: `vp_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  // Une IP fictive par joueur de test : la limite de 30 ouvertures par minute vise une vraie IP.
  await page.setExtraHTTPHeaders({
    'cf-connecting-ip': `10.200.${Math.floor(Math.random() * 250)}.1`,
  });
}

for (const vp of VIEWPORTS) {
  test(`${vp.name} : « Déchirer » visible sans défiler, récap sans défilement horizontal`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/dev/animations');
    await page.getByTestId('toggle-reduced').check();
    for (const count of [1, 7]) {
      await page.getByTestId(`open-${count}`).click();
      await fullyVisible(page, 'tear');
      await page.screenshot({ path: `captures/vp-${vp.name}-tear-${count}.png` });
      await page.getByTestId('tear').click();
      await page.getByTestId('reveal-all').click();
      await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'recap');
      const cards = page.getByTestId('recap-grid').locator('.op-best-card');
      await expect(cards).toHaveCount(count * 5);
      await noHorizontalScroll(page, '[data-testid="recap-grid"]');
      await noHorizontalScroll(page);
      if (count === 1) {
        // Les 5 cartes d'un pack tiennent à l'écran, sans défiler.
        for (let i = 0; i < 5; i++) {
          const box = (await cards.nth(i).boundingBox())!;
          expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
        }
        if (vp.name === 'desktop') {
          const ys = await Promise.all(
            [0, 4].map(async (i) => (await cards.nth(i).boundingBox())!.y),
          );
          expect(ys[0]).toBe(ys[1]); // 5 sur une ligne
        }
      }
      await page.screenshot({ path: `captures/vp-${vp.name}-recap-${count}.png` });
      await page.getByTestId('recap').getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
      await expect(page.getByTestId('pack-opening')).toHaveCount(0);
    }
  });
}

test('accueil : le pack ouvre tout le stock, une seule fois même en double clic', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/');
  const pack = page.getByTestId('home-pack');
  await expect(pack).toHaveAccessibleName('Ouvrir les 10 packs');
  await expect(page.getByText('×10')).toBeVisible();
  await page.screenshot({ path: 'captures/home-pack.png' });
  await pack.dblclick();
  await expect(page.getByTestId('pack-opening')).toBeVisible();
  await expect(page.getByTestId('tear')).toHaveText('DÉCHIRER LES 10 PACKS');
  await expect
    .poll(
      async () => (await (await page.request.get('/api/openings/pending')).json()).openings.length,
      { timeout: 20_000 },
    )
    .toBe(10);
  const me = await (await page.request.get('/api/me')).json();
  expect(me.packsAvailable).toBe(0);

  // Stock vide : pack grisé avec le décompte.
  await page.goto('/');
  await expect(page.getByTestId('home-pack')).toBeDisabled();
  await page.screenshot({ path: 'captures/home-pack-empty.png' });
});

test('fiche carte : « ← Retour » garde filtres et défilement ; arrivée directe → classeur', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.goto('/catalogue?sort=rarity');
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await page.getByRole('button', { name: 'Afficher plus' }).click();
  await page.mouse.wheel(0, 1600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  const scrolled = await page.evaluate(() => window.scrollY);
  // Clic sur une carte déjà à l'écran (un clic Playwright sur un élément hors écran ferait
  // d'abord défiler la page).
  await page.mouse.click(820, 450);
  await expect(page).toHaveURL(/\/carte\/\d+$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByTestId('back').click();
  await expect(page).toHaveURL(/\/catalogue\?sort=rarity$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled - 300);

  // Échap revient aussi en arrière ; arrivée directe sur une fiche : retour au classeur.
  await page.locator('.card-grid [data-face]').first().click();
  await expect(page.getByTestId('back')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/catalogue\?sort=rarity$/);
  const id = (await (await page.request.get('/api/catalogue?pageSize=1')).json()).cards[0].cardId;
  const fresh = await page.context().newPage();
  await fresh.goto(`/carte/${id}`);
  await fresh.getByTestId('back').click();
  await expect(fresh).toHaveURL(/\/codex$/);
});

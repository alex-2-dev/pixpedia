import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/** Menu principal à gauche (API de dev réelle) : desktop, tablette, mobile. */
async function login(page: Page) {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.9.${Math.floor(Math.random() * 250)}`,
    },
    data: {
      username: `menu_${id}`,
      email: `menu_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
}

/** Aucune page ne déborde en largeur. */
async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const PAGES = ['/', '/codex', '/codex/doublons', '/sets', '/catalogue', '/reglages'];

test('desktop : barre fixe de 240 px, repliable en icônes, choix gardé dans le profil', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.goto('/codex');
  const sidebar = page.getByTestId('sidebar');
  await expect(sidebar).toBeVisible();
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(240, -1);
  const nav = page.getByRole('navigation', { name: 'Menu principal' });
  await expect(nav.getByRole('link', { name: 'Classeur' })).toHaveAttribute('aria-current', 'page');
  await expect(sidebar).toContainText('10/10');
  await page.screenshot({ path: 'captures/menu-desktop.png' });

  const saved = page.waitForRequest(
    (r) => r.url().endsWith('/api/me/preferences') && r.method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Replier le menu' }).click();
  expect((await saved).postDataJSON()).toEqual({ sidebarCollapsed: true });
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(72, -1);
  await page.screenshot({ path: 'captures/menu-desktop-collapsed.png' });
  await page.reload();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(72, -1);
  // Icônes seules : les liens gardent leur nom accessible.
  await expect(nav.getByRole('link', { name: 'Sets' })).toBeVisible();
  await page.getByRole('button', { name: 'Déplier le menu' }).click();

  for (const path of PAGES) {
    await page.goto(path);
    await noHorizontalScroll(page);
  }
});

test('tablette : icônes seules par défaut, dépliable', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1180 });
  await login(page);
  await page.goto('/sets');
  const sidebar = page.getByTestId('sidebar');
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(72, -1);
  await page.screenshot({ path: 'captures/menu-tablet.png' });
  await page.getByRole('button', { name: 'Déplier le menu' }).click();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(240, -1);
  await page.screenshot({ path: 'captures/menu-tablet-open.png' });
  for (const path of PAGES) {
    await page.goto(path);
    await noHorizontalScroll(page);
  }
});

test('mobile : barre d’onglets en bas, sans masquer le contenu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/');
  const tabbar = page.getByTestId('tabbar');
  await expect(tabbar).toBeVisible();
  const box = (await tabbar.boundingBox())!;
  expect(box.y + box.height).toBeCloseTo(844, 0);
  const tabs = page.getByRole('navigation', { name: 'Onglets' });
  // 3e onglet : « Saison » quand le lot 3 est ouvert, « Sets » sinon.
  for (const name of ['Accueil', 'Classeur', /^(Sets|Saison)$/, 'Profil']) {
    await expect(tabs.getByRole('link', { name })).toBeVisible();
  }
  await expect(tabs.getByRole('link', { name: 'Accueil' })).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: 'captures/tabbar-mobile.png' });

  await tabs.getByRole('link', { name: 'Classeur' }).click();
  await expect(page).toHaveURL(/\/codex$/);
  await expect(tabs.getByRole('link', { name: 'Classeur' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // Le pied de page reste lisible au-dessus de la barre en bas de la page.
  await page.goto('/sets');
  await page.waitForLoadState('networkidle');
  // Tout en bas de la page (la liste se charge en plusieurs fois).
  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const footer = (await page.locator('.footer').boundingBox())!;
      return footer.y + footer.height;
    })
    .toBeLessThanOrEqual(box.y + 1);
  for (const path of PAGES) {
    await page.goto(path);
    await noHorizontalScroll(page);
  }
});

test('mobile : « Plus » ouvre le tiroir, focus gardé, fermé par Échap, clic dehors et glissé', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await login(page);
  await page.goto('/');
  const sidebar = page.getByTestId('sidebar');
  const menu = page.getByRole('button', { name: 'Plus : menu complet' });
  await expect(menu).toBeVisible();
  await expect(sidebar).not.toBeInViewport();
  await page.screenshot({ path: 'captures/menu-mobile-closed.png' });

  // Ouvert : focus dans le tiroir, Tab boucle sans en sortir.
  await menu.click();
  await expect(sidebar).toBeInViewport();
  await expect(page.getByTestId('sidebar-backdrop')).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())!.x).toBe(0);
  await page.screenshot({ path: 'captures/menu-mobile-open.png' });
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await sidebar.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(sidebar).not.toBeInViewport();
  await expect(menu).toBeFocused();

  // Clic sur le fond assombri.
  await menu.click();
  await page.getByTestId('sidebar-backdrop').click({ position: { x: 360, y: 400 } });
  await expect(sidebar).not.toBeInViewport();

  // Glissé vers la gauche.
  await menu.click();
  // Tiroir en place (fin de son animation d'ouverture) avant le geste.
  await expect.poll(async () => (await sidebar.boundingBox())!.x).toBe(0);
  const box = (await sidebar.boundingBox())!;
  await page.mouse.move(box.x + box.width - 20, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 300, { steps: 6 });
  await page.mouse.up();
  await expect(sidebar).not.toBeInViewport();

  // Un lien du tiroir mène à la page et referme le tiroir.
  await menu.click();
  await page
    .getByRole('navigation', { name: 'Menu principal' })
    .getByRole('link', { name: 'Sets' })
    .click();
  await expect(page).toHaveURL(/\/sets$/);
  await expect(sidebar).not.toBeInViewport();

  for (const path of PAGES) {
    await page.goto(path);
    await noHorizontalScroll(page);
  }
});

test('le menu disparaît pendant l’ouverture de packs (plein écran)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ouvrir 1', exact: true }).click();
  await expect(page.getByTestId('pack-opening')).toBeVisible();
  await expect(page.getByTestId('sidebar')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Menu principal' })).toHaveCount(0);
});

test('la barre d’onglets disparaît aussi pendant l’ouverture de packs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ouvrir 1', exact: true }).click();
  await expect(page.getByTestId('pack-opening')).toBeVisible();
  await expect(page.getByTestId('tabbar')).toHaveCount(0);
});

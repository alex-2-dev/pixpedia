import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/** Éditions (remake, remaster, portage) : bandeau sur la carte et éditions possédées sur la fiche. */
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const vp of VIEWPORTS) {
  test(`bandeau d’édition sur la carte (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto('/galerie');
    const item = page.getByTestId('gallery-ÉDITION REMAKE');
    await item.scrollIntoViewIfNeeded();
    const banner = item.getByTestId('edition-banner');
    await expect(banner).toContainText('REMAKE · 2024');
    await expect(banner).toContainText('PS5 · PC');
    await expect(item).toContainText('ORIGINAL 2011');
    await item.screenshot({ path: `captures/edition-card-${vp.name}.png` });
  });

  test(`fiche carte : éditions possédées (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    const id = randomUUID().slice(0, 8);
    const res = await page.request.post('/api/auth/register', {
      headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.31.7` },
      data: {
        username: `edit_${id}`,
        email: `edit_${id}@example.fr`,
        password: 'motdepasse-solide-42',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.ok()).toBe(true);
    const { cards } = await (await page.request.get('/api/catalogue?pageSize=1')).json();
    const cardId = cards[0].cardId;
    // Exemplaire simulé : 3 dont 2 remakes de 2019.
    await page.route(`**/api/cards/${cardId}`, async (route) => {
      const real = await (await route.fetch()).json();
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          ...real,
          owned: [
            {
              copyId: 1,
              finish: 'normal',
              isBound: false,
              quantity: 3,
              forTrade: 0,
              locked: 0,
              firstObtainedAt: '2026-10-15T10:00:00Z',
              eventName: null,
              editions: [
                {
                  gameId: 2,
                  kind: 'remake',
                  name: 'Remake',
                  year: 2019,
                  platforms: 'PS4 · PC',
                  originalYear: 1998,
                  quantity: 2,
                },
              ],
            },
          ],
        }),
      });
    });
    await page.goto(`/carte/${cardId}`);
    await expect(page.getByTestId('owned-editions')).toContainText('dont remake 2019 ×2');
    await page.screenshot({ path: `captures/edition-owned-${vp.name}.png`, fullPage: true });
  });
}

import { expect, test, type Page } from '@playwright/test';

const hidden = async (page: Page) => {
  const card = page.getByTestId('reveal-down');
  await expect(card.locator('.op-card')).toBeVisible();
  await expect(card.locator('.pxcard, [data-rarity], [data-finish]')).toHaveCount(0);
  await expect(card.locator('[data-back]')).toHaveAttribute('data-back', 'standard');
  expect(await card.innerText()).not.toMatch(/boss|holo|nebula|drift/i);
};

test('un Boss Holo reste indétectable dans le DOM jusqu’au toucher (WebKit)', async ({ page }) => {
  await page.goto('/dev/animations');
  await expect(page.getByRole('heading', { name: 'Animations' })).toBeVisible();
  await page.getByTestId('open-1').click();
  await page.getByTestId('tear').click();
  await expect(page.getByTestId('reveal-down').locator('.op-card')).toBeVisible({ timeout: 6000 });

  for (let index = 0; index < 3; index++) {
    await hidden(page);
    await page.getByTestId('reveal-down').locator('.op-card').click({ force: true });
    await expect
      .poll(async () => {
        if (await page.getByTestId('drop-stage').count()) return 'overlay';
        if (await page.getByTestId('reveal-up').locator('.op-card').count()) return 'face-up';
        return 'pending';
      })
      .not.toBe('pending');
    if (await page.getByTestId('drop-stage').count()) {
      await expect(page.getByRole('button', { name: 'AJOUTER AU CODEX' })).toBeVisible({
        timeout: 6000,
      });
      await page.getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
    }
    await expect(page.getByTestId('reveal-up').locator('.op-card')).toBeVisible();
    await page.getByTestId('reveal-up').locator('.op-card').click({ force: true });
    await expect(page.getByTestId('reveal-down').locator('.op-card')).toBeVisible();
  }

  await hidden(page);
  await expect(page.getByTestId('left-line')).toHaveText('ENCORE 1 CARTE');
  await page.getByTestId('reveal-down').locator('.op-card').click({ force: true });
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-step', 'drop-boss');
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-step', 'finish-holo', {
    timeout: 8000,
  });
});
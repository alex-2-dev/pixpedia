import { expect, test, type Page } from '@playwright/test';

const hidden = async (page: Page) => {
  const card = page.getByTestId('reveal-down');
  await expect(card.locator('.op-card')).toBeVisible();
  await expect(card.locator('.pxcard, [data-rarity], [data-finish]')).toHaveCount(0);
  await expect(card.locator('[data-back]')).toHaveAttribute('data-back', 'standard');
  expect(await card.innerText()).not.toMatch(/boss|holo|nebula|drift/i);
};

/**
 * Touche la carte cachée une fois son entrée finie (elle arrive en zoomant depuis le bas en 0,5 s :
 * un clic forcé plus tôt tomberait à côté). La respiration qui suit tourne en boucle, d'où `force`.
 */
async function tapHidden(page: Page) {
  const card = page.getByTestId('reveal-down').locator('.op-card');
  await card.evaluate((el) =>
    Promise.all(
      el
        .getAnimations()
        .filter((a) => (a as CSSAnimation).animationName === 'opRvIn')
        .map((a) => a.finished),
    ),
  );
  await card.click({ force: true });
}

test('un Boss Holo reste indétectable dans le DOM jusqu’au toucher', async ({ page }) => {
  await page.goto('/dev/animations');
  await expect(page.getByRole('heading', { name: 'Animations' })).toBeVisible();
  await page.getByTestId('open-1').click();
  await page.getByTestId('tear').click();
  await expect(page.getByTestId('reveal-down').locator('.op-card')).toBeVisible({ timeout: 6000 });

  for (let index = 0; index < 3; index++) {
    await hidden(page);
    await tapHidden(page);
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
  await tapHidden(page);
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-step', 'drop-boss');
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-step', 'finish-holo', {
    timeout: 8000,
  });
});

/** Rareté ou finition écrite n'importe où dans l'écran d'ouverture (texte, classe, data-*, style). */
const LEAK =
  /\b(starter|bonus|combo|boss|final|hof|hall of fame|holo|full ?art|fullart|arena|arène)\b|#(8A93A6|3FB27F|3D8BFF|A05CFF|FF8A3D)/i;
const OPENINGS = Number(process.env.E2E_LEAK_OPENINGS ?? 50);

test(`${OPENINGS} ouvertures d’affilée : aucune carte cachée ne trahit sa rareté`, async ({
  page,
}, info) => {
  test.setTimeout(OPENINGS * 60_000);
  await page.goto('/dev/animations');
  await expect(page.getByRole('heading', { name: 'Animations' })).toBeVisible();
  // Mode réduit : mêmes écrans, sans attendre la fin des animations.
  await page.getByTestId('toggle-reduced').check();
  const opening = page.getByTestId('pack-opening');
  const down = page.getByTestId('reveal-down');
  const up = page.getByTestId('reveal-up');
  const stage = page.getByTestId('drop-stage');
  let checked = 0;

  for (let run = 0; run < OPENINGS; run++) {
    await page.getByTestId(run % 2 ? 'open-7' : 'open-1').click();
    await page.getByTestId('tear').click();
    await expect(down.locator('.op-card')).toBeVisible({ timeout: 6000 });

    for (let card = 0; ; card++) {
      // Face cachée : seul le dos standard, rien qui nomme la rareté ou la finition.
      await expect(down.locator('[data-back]')).toHaveAttribute('data-back', 'standard');
      await expect(down.locator('.pxcard, [data-rarity], [data-finish]')).toHaveCount(0);
      expect(await opening.evaluate((el) => el.outerHTML)).not.toMatch(LEAK);
      checked++;

      await tapHidden(page);
      await expect
        .poll(async () => ((await stage.count()) ? 'overlay' : (await up.count()) ? 'up' : 'wait'))
        .not.toBe('wait');
      if (await stage.count()) {
        await stage.getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
        await expect(stage).toHaveCount(0);
      }
      await up.locator('.op-card').click({ force: true });
      // Passage à la carte suivante : capture de l'instant où le bug intermittent apparaissait.
      if (card === 0 && run % 10 === 0) {
        await page.screenshot({ path: `captures/leak-${info.project.name}-${run}.png` });
      }
      if (await page.getByTestId('recap').count()) break;
      await expect(down.locator('.op-card')).toBeVisible();
    }
    await page.getByTestId('recap').getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
    await expect(opening).toHaveCount(0);
  }
  expect(checked).toBe(Math.ceil(OPENINGS / 2) * 5 + Math.floor(OPENINGS / 2) * 35);
});

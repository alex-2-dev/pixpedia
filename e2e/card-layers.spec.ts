import { expect, test, type Page } from '@playwright/test';

/**
 * Calques des cartes et sens de rotation (spec §23.0 ter), sur la grille de contrôle /dev/cards :
 * toutes les raretés × éditions. Chromium (projet par défaut) et WebKit (`cards-webkit`).
 */

/**
 * Chaque retournement est mesuré au moment où il commence (observateur posé avant le clic) :
 * l'animation est mise à mi-course et on lit le 3ᵉ terme de la matrice (−sin θ). Sortie vers
 * −90° : positif ; entrée depuis +90° : négatif. Indépendant de la vitesse de rendu.
 */
async function watchFlips(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { flips: { out: number[]; in: number[] } };
    w.flips = { out: [], in: [] };
    const measure = (el: Element, phase: 'out' | 'in') => {
      const anims = el.getAnimations();
      for (const a of anims) {
        a.pause();
        a.currentTime = 125;
      }
      const m = getComputedStyle(el).transform;
      w.flips[phase].push(m.startsWith('matrix3d(') ? Number(m.slice(9, -1).split(',')[2]) : 0);
      for (const a of anims) a.play();
    };
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as Element;
        if (el.classList.contains('pxcard__inner--out')) measure(el, 'out');
        if (el.classList.contains('pxcard__inner--in')) measure(el, 'in');
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
}

test('toutes les cartes tournent dans le même sens (−90°, jamais +90°)', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/dev/cards');
  await page.getByRole('button', { name: 'Toutes les raretés' }).click();
  await expect(page.locator('.dev-cards__cell')).toHaveCount(42);
  const cards = await page.locator('.pxcard__inner').count();
  await watchFlips(page);
  for (const way of ['vers le dos', 'vers le recto']) {
    await page.evaluate(() => {
      (window as unknown as { flips: { out: number[]; in: number[] } }).flips = { out: [], in: [] };
    });
    await page.getByTestId('flip-all').click();
    await expect
      .poll(
        () =>
          page.evaluate(() => (window as unknown as { flips: { in: number[] } }).flips.in.length),
        {
          timeout: 30_000,
        },
      )
      .toBe(cards);
    const flips = await page.evaluate(
      () => (window as unknown as { flips: { out: number[]; in: number[] } }).flips,
    );
    expect(flips.out.length, `retournement ${way}`).toBe(cards);
    expect(
      flips.out.every((v) => v > 0.05),
      `sortie vers −90° (${way})`,
    ).toBe(true);
    expect(
      flips.in.every((v) => v < -0.05),
      `entrée depuis +90° (${way})`,
    ).toBe(true);
    await expect(page.locator('.pxcard__inner--out, .pxcard__inner--in')).toHaveCount(0, {
      timeout: 15_000,
    });
  }
});

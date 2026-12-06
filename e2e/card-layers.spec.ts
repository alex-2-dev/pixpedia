import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { createDb } from '../packages/db/src/index';

process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  await pool.end();
});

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
  await expect(page.locator('.dev-cards__cell[data-testid^="cell-"]')).toHaveCount(48);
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

/**
 * Couronne de lauriers du Hall of Fame entièrement visible : aucun parent qui coupe ce qui
 * dépasse (overflow, rendu à la demande, contain) ne la rogne. Renvoie le nombre de couronnes.
 */
async function laurelsUnclipped(page: Page): Promise<number> {
  const result = await page.evaluate(() => {
    // Lauriers du Hall of Fame, couronne et plaque du Boss final, bannière du Boss.
    const laurels = [...document.querySelectorAll('[data-ornament]')];
    const clipped: string[] = [];
    for (const svg of laurels) {
      const r = svg.getBoundingClientRect();
      for (let el = svg.parentElement; el && el !== document.body; el = el.parentElement) {
        const cs = getComputedStyle(el);
        const clips =
          cs.overflow !== 'visible' ||
          cs.clipPath !== 'none' ||
          cs.contentVisibility === 'auto' ||
          /paint|strict|content/.test(cs.contain);
        if (!clips) continue;
        const p = el.getBoundingClientRect();
        if (
          r.top < p.top - 1 ||
          r.left < p.left - 1 ||
          r.right > p.right + 1 ||
          r.bottom > p.bottom + 1
        ) {
          clipped.push(`${el.className || el.tagName} coupe la couronne`);
        }
      }
    }
    return { count: laurels.length, clipped };
  });
  expect(result.clipped).toEqual([]);
  return result.count;
}

test('ornements entiers (lauriers, plaque Boss final) : classeur, fiche, révélation', async ({
  page,
  baseURL,
}) => {
  // Le cookie de session de dev est « Secure » : Chromium l'accepte sur http://localhost, pas
  // WebKit. On le pose donc à la main depuis la réponse (en prod, HTTPS : rien à faire).
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.45.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `laurier_${id}`,
      email: `laurier_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL! }]);
  const { rows } = await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound)
     select $1, p.id, f, false
     from ((select id, 'hof' as r from cards where rarity = 'hof'
              and series_id = (select max(id) from series) order by id limit 1)
           union all
           (select id, 'final' from cards where rarity = 'final'
              and series_id = (select max(id) from series) order by id limit 1)) p,
          unnest(array['normal', 'fullart']) f
     order by p.r desc
     returning card_id`,
    [userId],
  );
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/codex');
    await expect(page.locator('[data-ornament="laurel"]').first()).toBeVisible();
    expect(await laurelsUnclipped(page)).toBeGreaterThan(0);
    await expect(page.locator('[data-ornament="final-plaque"]').first()).toBeVisible();
    for (const row of [rows[0], rows[rows.length - 1]]) {
      await page.goto(`/carte/${row.card_id}`);
      await expect(page.locator('[data-ornament]').first()).toBeVisible();
      expect(await laurelsUnclipped(page)).toBeGreaterThan(0);
    }
  }
  // Révélation plein écran d'un Hall of Fame (page de contrôle des animations).
  await page.goto('/dev/animations');
  await page.getByTestId('play-hof').click();
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-state', 'final', {
    timeout: 15_000,
  });
  expect(await laurelsUnclipped(page)).toBeGreaterThan(0);
  // Drop Boss final : couronne et plaque entières.
  await page.getByRole('button', { name: 'Fermer' }).click();
  await page.getByTestId('play-final').click();
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-state', 'final', {
    timeout: 15_000,
  });
  await expect(page.locator('[data-ornament="final-plaque"]').first()).toBeVisible();
  expect(await laurelsUnclipped(page)).toBeGreaterThan(0);
  // Hall of Fame Full art : la couronne reste entière à la fin de la finition.
  await page.getByRole('button', { name: 'Fermer' }).click();
  await page.getByTestId('play-hof-fullart').click();
  // Attendre la finition elle-même (pas la fin du drop qui la précède), puis son état final.
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-step', 'finish-fullart', {
    timeout: 15_000,
  });
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-state', 'final', {
    timeout: 15_000,
  });
  await expect
    .poll(() => page.locator('.fa-mask').evaluate((el) => getComputedStyle(el).clipPath))
    .toBe('none');
  expect(await laurelsUnclipped(page)).toBeGreaterThan(0);
});

test('révélation Full art : plus de bandes, aucun mouvement vertical', async ({ page }) => {
  await page.goto('/dev/animations');
  await page.getByTestId('play-fullart').click();
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-step', 'finish-fullart');
  expect(await page.locator('.fa-strip').count()).toBe(0);
  // Déplacement vertical de l'illustration (gros plan et apparition) sur toute l'animation.
  const maxShiftY = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let max = 0;
        const start = performance.now();
        const tick = () => {
          for (const el of document.querySelectorAll('.fa-kb, .fa-reveal')) {
            const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
            max = Math.max(max, Math.abs(m.m42));
          }
          if (performance.now() - start < 3000) requestAnimationFrame(tick);
          else resolve(max);
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(maxShiftY).toBeLessThan(0.5);
  await expect(page.getByTestId('drop-stage')).toHaveAttribute('data-state', 'final', {
    timeout: 5000,
  });
});

test('captures recto et verso de chaque Boss+ × édition', async ({ page }, info) => {
  // 21 cartes animées en grand : plus long sous WebKit (iPhone émulé).
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto('/dev/cards');
  await page.evaluate(() => document.fonts.ready);
  const engine = info.project.name.includes('webkit') ? 'webkit' : 'chromium';
  const editions = ['normale', 'holo', 'fullart', 'arena', 'vip', 'saison', 'cw', 'combat'];
  for (const face of ['recto', 'verso']) {
    if (face === 'verso') {
      await page.getByTestId('flip-all').click();
      await expect(page.locator('.pxcard__inner--out, .pxcard__inner--in')).toHaveCount(0, {
        timeout: 15_000,
      });
    }
    for (const rarity of ['boss', 'final', 'hof']) {
      // Boss et plus : le cadre et le dos de rareté restent, quelle que soit l'édition.
      for (const e of editions) {
        const cell = page.getByTestId(`cell-${rarity}-${e}`);
        if (face === 'recto') await expect(cell.locator('[data-layers="rarity"]')).toHaveCount(1);
        else await expect(cell.locator(`[data-back="${rarity}"]`)).toHaveCount(1);
      }
      // Capture de la zone de la rangée, sans attendre qu'elle soit « stable » : WebKit ne la
      // voit jamais immobile (respiration et reflets en boucle).
      const row = page.getByTestId(`row-${rarity}`);
      await row.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      const box = (await row.boundingBox())!;
      await page.screenshot({
        path: `captures/cartes-${rarity}-${face}-${engine}.png`,
        clip: box,
        animations: 'disabled',
      });
    }
  }
});

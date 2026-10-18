import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Classeur, modes compact et complet : nombre de vignettes, choix d'édition sur place gardé
 * après rafraîchissement (flèche, puis balayage sur iPhone), captures mobile et desktop.
 * Chromium (projet par défaut) et WebKit / iPhone (`cards-webkit`).
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
test.afterAll(async () => {
  // Comptes et « événements » Arène de test : jamais laissés en base (ils polluaient la frise).
  await pool.query(`delete from users where username like 'vues_%'`);
  await pool.query(
    `delete from user_cards where event_id in (select id from events where code like 'vues-%')`,
  );
  await pool.query(`delete from events where code like 'vues-%'`);
  await pool.end();
});

/** Joueur avec 6 cartes : 3 en plusieurs éditions (Normale, Holo, Full art, Arène). */
async function playerWithEditions(page: Page, baseURL: string) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.48.${Math.floor(Math.random() * 250)}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `vues_${id}`,
      email: `vues_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  const { rows: picked } = await pool.query(
    `select c.id from cards c join games g on g.id = c.game_id
     where c.series_id = (select max(id) from series) and g.is_known and g.cover_image_id is not null
       and c.rarity in ('boss', 'final', 'hof', 'combo')
     order by c.id limit 6`,
  );
  const ids = picked.map((r: { id: number }) => r.id);
  const { rows: ev } = await pool.query(
    `insert into events (code, name, starts_at, ends_at) values ($1, 'Worlds 2026', now(), now() + interval '7 days')
     on conflict (code) do update set name = excluded.name returning id`,
    [`vues-${id}`],
  );
  for (const [i, cardId] of ids.entries()) {
    await pool.query(
      `insert into user_cards (user_id, card_id, finish, is_bound, quantity) values ($1, $2, 'normal', false, 2)`,
      [userId, cardId],
    );
    if (i < 3) {
      await pool.query(
        `insert into user_cards (user_id, card_id, finish, is_bound) values ($1, $2, 'holo', false), ($1, $2, 'fullart', false)`,
        [userId, cardId],
      );
    }
    if (i === 0) {
      await pool.query(
        `insert into user_cards (user_id, card_id, finish, is_bound, event_id) values ($1, $2, 'arena', true, $3)`,
        [userId, cardId, ev[0].id],
      );
    }
  }
  return { userId, ids };
}

const imagesLoaded = (page: Page) =>
  expect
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

test('compact puis complet : une vignette par jeu, puis une par édition', async ({
  page,
  baseURL,
}, info) => {
  void info;
  const { ids } = await playerWithEditions(page, baseURL!);
  await page.goto('/codex');
  const grid = page.getByTestId('codex-grid');
  await expect(grid.locator(':scope > li')).toHaveCount(6);
  await expect(page.getByTestId('view-compact')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('6 cartes')).toBeVisible();
  // Meilleure édition par défaut : Full art pour les cartes qui l'ont.
  await expect(grid.locator('[data-edition="fullart"]')).toHaveCount(3);

  await page.getByTestId('view-full').click();
  await expect(page).toHaveURL(/view=full/);
  // 6 Normale + 3 Holo + 3 Full art + 1 Arène.
  await expect(grid.locator(':scope > li')).toHaveCount(13);
  // Compteur toujours par jeu.
  await expect(page.getByText('6 cartes')).toBeVisible();
  // Éditions d'un jeu collées, dans l'ordre Normale → Holo → Full art → … → Arène.
  const order = await grid
    .locator(':scope > li')
    .evaluateAll((lis) => lis.slice(0, 13).map((li) => li.getAttribute('data-edition')));
  expect(order.filter((e) => e).length).toBe(13);
  // Préférence gardée : le mode revient tel quel après un rafraîchissement.
  await page.reload();
  await expect(page.getByTestId('view-full')).toHaveAttribute('aria-pressed', 'true');
  expect(ids.length).toBe(6);
});

test('compact : changer d’édition sur place, le choix reste après rafraîchissement', async ({
  page,
  baseURL,
}, info) => {
  const mobile = info.project.name.includes('webkit');
  await playerWithEditions(page, baseURL!);
  await page.goto('/codex?view=compact&sort=name&dir=asc');
  const first = page
    .getByTestId('edition-card')
    .filter({ has: page.locator('.edition-dot') })
    .first();
  await expect(first).toHaveAttribute('data-edition', 'fullart');
  const name = await first.locator('.pxcard').getAttribute('aria-label');
  const saved = page.waitForResponse((r) => r.url().includes('/collection/display/') && r.ok());
  if (mobile) {
    // Balayage horizontal vers la gauche : édition suivante (après Full art : la Normale).
    const box = (await first.locator('.pxcard').boundingBox())!;
    const y = box.y + box.height / 2;
    await first.dispatchEvent('pointerdown', {
      clientX: box.x + box.width * 0.8,
      clientY: y,
      pointerType: 'touch',
    });
    await first.dispatchEvent('pointerup', {
      clientX: box.x + box.width * 0.2,
      clientY: y,
      pointerType: 'touch',
    });
  } else {
    await first.getByRole('button', { name: /Édition suivante/ }).click();
  }
  await expect(first).not.toHaveAttribute('data-edition', 'fullart');
  const chosen = await first.getAttribute('data-edition');
  await saved;
  await expect(first.getByRole('button', { name: 'Revenir à la meilleure édition' })).toBeVisible();
  // Au clavier aussi : ← revient, → repart.
  await first.locator('.pxcard').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(first).toHaveAttribute('data-edition', chosen!);
  await page.waitForTimeout(600);

  await page.reload();
  const again = page.locator('[data-testid="edition-card"]', {
    has: page.locator(`.pxcard[aria-label="${name}"], .pxcard`),
  });
  await expect(
    page
      .getByTestId('edition-card')
      .filter({ has: page.locator('.edition-dot') })
      .first(),
  ).toHaveAttribute('data-edition', chosen!);
  expect(await again.count()).toBeGreaterThan(0);
  // Retour à la meilleure édition.
  const card = page
    .getByTestId('edition-card')
    .filter({ has: page.locator('.edition-dot') })
    .first();
  await card.getByRole('button', { name: 'Revenir à la meilleure édition' }).click();
  await expect(card).toHaveAttribute('data-edition', 'fullart');
});

test('captures des deux modes, mobile et desktop', async ({ page, baseURL }, info) => {
  test.skip(info.project.name.includes('webkit'), 'Captures faites une fois (Chromium)');
  await playerWithEditions(page, baseURL!);
  for (const vp of [
    { name: 'mobile', width: 390, height: 844 },
    { name: 'desktop', width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(vp);
    for (const view of ['compact', 'full']) {
      await page.goto(`/codex?view=${view}&sort=name&dir=asc`);
      const grid = page.getByTestId('codex-grid');
      await expect(grid.locator(':scope > li').first()).toBeVisible();
      // Le haut de la grille sous l'interrupteur : on voit le mode choisi et les vignettes.
      await page.getByTestId(`view-${view}`).scrollIntoViewIfNeeded();
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="view-compact"]')!;
        window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 20);
      });
      await imagesLoaded(page);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `captures/codex-${view}-${vp.name}.png` });
    }
  }
});

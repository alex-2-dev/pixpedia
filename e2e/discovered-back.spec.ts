import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Dos spécial seulement si la carte est découverte (spec §24.4), sur l'API de dev réelle.
 * Le compte de test vit dans la base de dev, jamais en prod.
 */
const SPECIAL = ['boss', 'final', 'hof'];

async function backOf(page: Page, cardId: number) {
  await page.goto(`/carte/${cardId}`);
  const card = page.locator('.detail-card [data-face]');
  await expect(card).toHaveAttribute('data-face', 'front');
  await card.click();
  await expect(card).toHaveAttribute('data-face', 'back');
  return card.locator('[data-back]').getAttribute('data-back');
}

async function firstSpecialCard(request: APIRequestContext): Promise<number> {
  const { sets } = await (await request.get('/api/sets?type=decade')).json();
  for (const set of sets as { key: string }[]) {
    const detail = await (await request.get(`/api/sets/decade/${set.key}?pageSize=100`)).json();
    const card = (detail.cards as { cardId: number; rarity: string; owned: boolean }[]).find(
      (c) => SPECIAL.includes(c.rarity) && !c.owned,
    );
    if (card) return card.cardId;
  }
  throw new Error('aucune carte Boss ou plus dans les sets de dev');
}

test('dos standard tant que la carte n’est pas découverte, dos spécial ensuite', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const id = randomUUID().slice(0, 8);
  const register = await page.request.post('/api/auth/register', {
    // Une IP fictive par compte : la limite de 5 inscriptions par heure vise une vraie IP.
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1`,
    },
    data: {
      username: `back_${id}`,
      email: `back_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(register.ok()).toBe(true);

  // Carte Boss (ou plus) jamais possédée : son dos spécial ne se montre pas.
  const unknown = await firstSpecialCard(page.request);
  expect((await (await page.request.get(`/api/cards/${unknown}`)).json()).discovered).toBe(false);
  expect(await backOf(page, unknown)).toBe('standard');

  // Les 10 packs du nouveau compte, révélés : une carte Boss ou plus tirée montre son dos spécial.
  const { packs } = await (await page.request.get('/api/packs')).json();
  const drawn: { cardId: number; rarity: string }[] = [];
  for (let i = 0; i < 10; i++) {
    const opened = await page.request.post('/api/packs/open', {
      data: { packTypeId: packs[0].id, idempotencyKey: randomUUID() },
    });
    if (!opened.ok()) break;
    const { openingId } = await opened.json();
    const all = await page.request.post(`/api/packs/openings/${openingId}/reveal-all`);
    drawn.push(...(await all.json()).cards);
  }
  const special = drawn.find((c) => SPECIAL.includes(c.rarity));
  test.skip(!special, 'aucune carte Boss ou plus dans 10 packs (2,4 % des cas)');
  expect((await (await page.request.get(`/api/cards/${special!.cardId}`)).json()).discovered).toBe(
    true,
  );
  expect(await backOf(page, special!.cardId)).not.toBe('standard');
  await page.screenshot({ path: 'captures/discovered-back.png' });
});

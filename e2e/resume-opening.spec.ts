import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';

/**
 * Ouverture interrompue (API de dev réelle) : le tirage est fait au clic, il attend sur le serveur
 * et se reprend depuis l'accueil, après un rafraîchissement ou un retour en arrière.
 */
async function newPlayer(page: Page) {
  const id = randomUUID().slice(0, 8);
  const res = await page.request.post('/api/auth/register', {
    // Une IP fictive par compte : la limite de 5 inscriptions par heure vise une vraie IP.
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1`,
    },
    data: {
      username: `resume_${id}`,
      email: `resume_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
}

const pending = async (page: Page) =>
  (await (await page.request.get('/api/openings/pending')).json()).openings as {
    openingId: number;
    total: number;
    revealedCount: number;
  }[];

/** Touche la carte cachée une fois son entrée finie, et renvoie le nom de la carte révélée. */
async function revealOne(page: Page) {
  const card = page.getByTestId('reveal-down').locator('.op-card');
  // Fin de l'entrée (0,5 s) ; la respiration qui suit tourne en boucle.
  await card.evaluate((el) =>
    Promise.all(
      el
        .getAnimations()
        .filter((a) => (a as CSSAnimation).animationName === 'opRvIn')
        .map((a) => a.finished),
    ),
  );
  await card.click({ force: true });
  const stage = page.getByTestId('drop-stage');
  const up = page.getByTestId('reveal-up');
  await expect
    .poll(async () => ((await stage.count()) ? 'overlay' : (await up.count()) ? 'up' : 'wait'))
    .not.toBe('wait');
  if (await stage.count()) {
    await stage.getByRole('button', { name: 'AJOUTER AU CODEX' }).click();
  }
  return up.locator('.op-card').getAttribute('aria-label');
}

test('retour à l’accueil pendant la déchirure : encart, puis « Reprendre » montre le même tirage', async ({
  page,
}) => {
  await newPlayer(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ouvrir 1', exact: true }).click();
  await page.getByTestId('tear').click();
  await expect.poll(async () => (await pending(page)).length).toBe(1);
  const [opening] = await pending(page);
  await page.goBack();

  // Accueil : stock relu sur le serveur (9/10) et encart du tirage à révéler.
  await expect(page.getByTestId('pending-opening')).toBeVisible();
  await expect(page.getByTestId('stock')).toHaveText('9');
  await page.screenshot({ path: 'captures/resume-banner.png' });
  await page.getByRole('button', { name: 'Reprendre' }).click();

  await expect(page.getByTestId('reveal-down').locator('.op-card')).toBeVisible();
  await expect(page.getByTestId('left-line')).toHaveText('ENCORE 4 CARTES');
  const label = await revealOne(page);
  const served = await (await page.request.get(`/api/packs/openings/${opening!.openingId}`)).json();
  // La carte montrée est bien la première du tirage enregistré au clic.
  expect(label).toContain(served.revealed[0].name);
  expect(served.revealedCount).toBe(1);
});

test('rafraîchissement en pleine révélation : on reprend à la carte suivante', async ({ page }) => {
  await newPlayer(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ouvrir 1', exact: true }).click();
  await page.getByTestId('tear').click();
  await expect(page.getByTestId('reveal-down').locator('.op-card')).toBeVisible({ timeout: 8000 });
  await revealOne(page);
  await page.getByTestId('reveal-up').locator('.op-card').click({ force: true });
  // Adresse propre (05/12) : la reprise vit dans l'historique, pas dans l'URL.
  await expect(page).toHaveURL(/\/ouverture$/);

  await page.reload();
  await expect(page).toHaveURL(/\/ouverture$/);
  await expect(page.getByTestId('reveal-down').locator('.op-card')).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('left-line')).toHaveText('ENCORE 3 CARTES');
  // Toujours le dos standard sur la carte cachée (règle anti-fuite).
  await expect(page.getByTestId('reveal-down').locator('[data-back]')).toHaveAttribute(
    'data-back',
    'standard',
  );

  // « Tout révéler » depuis l'accueil : directement au récap, plus rien en attente.
  await page.goto('/');
  await page.getByRole('button', { name: 'Tout révéler' }).click();
  await expect(page.getByTestId('pack-opening')).toHaveAttribute('data-phase', 'recap', {
    timeout: 8000,
  });
  await expect.poll(async () => (await pending(page)).length).toBe(0);
});

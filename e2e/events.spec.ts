import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Événements (lot 7) : planificateur du back-office, puis pages des joueurs. Captures mobile et
 * desktop. Comptes et événements de test supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  await pool.query(`delete from events where code like 'E2E%'`);
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

/** Joueur de 30 jours avec 2 exemplaires de 4 cartes Combo connues (décalées de `offset`). */
async function player(page: Page, baseURL: string, offset: number) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.63.${Math.floor(Math.random() * 250)}`;
  const username = `evt_${id}`;
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username,
      email: `${username}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  const session = /pixpedia_session=([^;]+)/.exec(res.headers()['set-cookie'] ?? '')![1]!;
  await page.context().addCookies([{ name: 'pixpedia_session', value: session, url: baseURL }]);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  await pool.query(`update users set created_at = now() - interval '30 days' where id = $1`, [
    userId,
  ]);
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, id, 'normal', false, 2 from (
       select c.id from cards c join games g on g.id = c.game_id
       where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
         and g.cover_image_id is not null and c.rarity = 'combo'
       order by c.id offset $2 limit 4) x`,
    [userId, offset],
  );
  return username;
}

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

for (const vp of VIEWPORTS) {
  test(`planificateur d’événements (${vp.name}) : création, matchs CSV, cartes, annonces`, async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(vp);
    const me = await player(page, baseURL!, 0);
    await pool.query(`update users set role = 'admin' where username = $1`, [me]);
    const year = vp.name === 'mobile' ? 2030 : 2031;
    const code = `E2E${vp.name === 'mobile' ? 'M' : 'D'}${Math.floor(Math.random() * 9000 + 1000)}`;
    await page.goto('/admin?onglet=events');
    const form = page.getByTestId('event-new');
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Nom (sans marque)').fill('Worlds de test');
    await form.getByLabel('Ouverture').fill(`${year}-10-25T10:00`);
    await form.getByLabel('Fermeture').fill(`${year}-11-08T22:00`);
    await form.getByRole('button', { name: 'Créer le brouillon' }).click();
    await expect(page.getByTestId('event-editor')).toContainText(code);

    await page.getByRole('button', { name: 'Compétition' }).click();
    await page
      .getByTestId('event-csv')
      .fill(
        'Quarts;2030-10-26T15:00:00Z;Rouges;Bleus;b\nFinale;2030-11-08T15:00:00Z;Verts;Jaunes;',
      );
    await page.getByTestId('event-csv-import').click();
    await page.getByTestId('event-matches-save').click();
    await expect(page.getByTestId('event-checks')).toContainText('2 matchs');

    await page.getByRole('button', { name: 'Cartes d’équipe' }).click();
    await page.getByRole('button', { name: '+ Collection' }).click();
    await page.getByRole('button', { name: '+ Équipe' }).click();
    await page.getByLabel('Équipe').fill('Rouges');
    await page
      .getByTestId('event-cards')
      .locator('input[type=file]')
      .setInputFiles({
        name: 'rouges.png',
        mimeType: 'image/png',
        buffer: Buffer.from(PNG, 'base64'),
      });
    await expect(page.getByTestId('event-cards').locator('img')).toHaveCount(1);
    await page.getByTestId('event-cards-save').click();
    await expect(page.getByTestId('event-checks')).toContainText('1/1');

    await page.getByRole('button', { name: 'Communication' }).click();
    for (const kind of ['teaser', 'launch', 'end']) {
      await page.getByRole('button', { name: '+ Annonce' }).click();
      const last = page.getByTestId('event-comms').locator('.event-ann').last();
      await last.locator('select').selectOption(kind);
      await last.locator('textarea').fill(`Annonce ${kind}`);
    }
    await page.getByRole('button', { name: 'Enregistrer les annonces' }).click();
    const checks = page.getByTestId('event-checks');
    await expect(checks.locator('li[data-ok=false]')).toHaveCount(1); // il manque les 2 validations
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/event-editor-${vp.name}.png`, fullPage: true });
    await page.getByRole('button', { name: /Valider/ }).click();
    await expect(page.getByText('Validé par : ' + me)).toBeVisible();
    await page.getByRole('button', { name: '← Frise' }).click();
    await expect(page.getByTestId(`event-row-${code}`)).toBeVisible();
    await page.screenshot({ path: `captures/event-frise-${vp.name}.png`, fullPage: true });
  });
}

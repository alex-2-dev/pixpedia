import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Communauté (lot 5, FEATURE_COMMUNITY ouvert en dev) : profil public, éditeur (avatar, titre,
 * vitrine), comparaison des collections. Captures mobile et desktop. Comptes supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

/** Joueur connecté sur `page`, avec `count` cartes connues (décalées de `offset`). */
async function player(page: Page, baseURL: string, count: number, offset = 0) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.62.${Math.floor(Math.random() * 250)}`;
  const username = `prof_${id}`;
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
  await pool.query(
    `insert into user_cards (user_id, card_id, finish, is_bound, quantity)
     select $1, id, 'normal', false, 1 from (
       select c.id from cards c join games g on g.id = c.game_id
       where c.series_id = (select max(id) from series) and g.is_known and g.status = 'eligible'
         and g.cover_image_id is not null
       order by array_position(array['hof','final','boss','combo','bonus','starter'], c.rarity), c.id
       offset $2 limit $3) x`,
    [userId, offset, count],
  );
  return username;
}

for (const vp of VIEWPORTS) {
  test(`profil public (${vp.name}) : éditeur, vitrine, comparaison`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 12);

    // Éditeur : avatar, couleur, titre gagné (Hall of Fame), 3 cartes en vitrine.
    await a.goto('/profil');
    await expect(a.getByTestId('profile-edit-page')).toBeVisible();
    await a.getByTestId('avatar-ghost').click();
    await a.getByRole('radio', { name: 'Couleur #FF8A3D' }).click();
    await a.getByTestId('profile-title').selectOption('earned:legend-hunter');
    const results = a.getByTestId('showcase-results').locator('.showcase-result .pxcard');
    await expect(results.first()).toBeVisible();
    for (let i = 0; i < 3; i++) await results.nth(i).click();
    await expect(a.getByTestId('showcase-picks').locator('li:not(.is-empty)')).toHaveCount(3);
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/profile-edit-${vp.name}.png`, fullPage: true });
    await a.getByTestId('profile-save').click();
    await expect(a.getByText('Profil enregistré')).toBeVisible();

    // Un autre joueur voit le profil, la vitrine et la comparaison.
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    await player(b, baseURL!, 4, 10);
    await b.goto(`/joueur/${alice}`);
    await expect(b.getByTestId('profile')).toContainText('Chasseur de légendes');
    await expect(b.getByTestId('profile-showcase').locator('.card-cell')).toHaveCount(3);
    await expect(b.getByTestId('profile-compare')).toContainText('10 cartes');
    await b.getByRole('button', { name: 'Voir les cartes qui me manquent' }).click();
    await expect(b.getByTestId('profile-missing').locator('.card-cell')).toHaveCount(10, {
      timeout: 15_000,
    });
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/profile-${vp.name}.png`, fullPage: true });

    // Profil privé : carte de visite seulement.
    await a.goto('/profil');
    await a.getByTestId('privacy-private').click();
    await a.getByTestId('profile-save').click();
    await expect(a.getByText('Profil enregistré')).toBeVisible();
    await b.reload();
    await expect(b.getByTestId('profile-private')).toBeVisible();
    await expect(b.getByTestId('profile-showcase')).toHaveCount(0);
    await ctxA.close();
    await ctxB.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`amis (${vp.name}) : recherche, demande, cloche, acceptation, blocage`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 2);
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 2);

    // Alice cherche Bruno et l'ajoute.
    await a.goto('/amis');
    await a.getByLabel('Chercher un joueur par son pseudo').fill(bruno);
    const row = a.getByTestId('friend-search').locator('li', { hasText: bruno });
    await row.getByRole('button', { name: 'Ajouter en ami' }).click();
    await expect(row).toContainText('Demande envoyée');

    // Bruno voit la cloche, ouvre le panneau et accepte.
    await b.goto('/');
    await expect(b.getByTestId('notif-count')).toHaveText('1');
    await b.getByTestId('notif-bell').click();
    await expect(b.getByTestId('notif-friend_request')).toContainText(alice);
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/notifications-${vp.name}.png` });
    await b.getByTestId('notif-friend_request').getByRole('button', { name: 'Accepter' }).click();
    await expect(b.getByTestId('notif-count')).toHaveCount(0);

    await a.reload();
    await expect(a.getByTestId('friend-list')).toContainText(bruno);
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/friends-${vp.name}.png`, fullPage: true });

    // Bruno bloque Alice depuis son profil : elle ne le voit plus.
    await b.goto(`/joueur/${alice}`);
    await expect(b.getByTestId('profile-friend')).toContainText('Ami');
    await b.getByTestId('profile-block').click();
    await b.getByTestId('profile-block').click();
    await expect(b.getByText('Joueur introuvable.')).toBeVisible();
    await a.goto(`/joueur/${bruno}`);
    await expect(a.getByText('Joueur introuvable.')).toBeVisible();
    await ctxA.close();
    await ctxB.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`fil d'activité (${vp.name}) : amis, global, réaction`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 1);
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 1);
    await a.request.post(`/api/friends/${bruno}`);
    await b.request.post(`/api/friends/${alice}/accept`);
    // Activité d'Alice : un Hall of Fame (sa carte) et un set terminé.
    await pool.query(
      `insert into activity (user_id, kind, card_id, payload)
       select u.id, 'drop_hof', uc.card_id, '{"finish":"holo"}' from users u
       join user_cards uc on uc.user_id = u.id where u.username = $1 limit 1`,
      [alice],
    );
    await pool.query(
      `insert into activity (user_id, kind, payload)
       select id, 'set_complete', '{"name":"Nintendo 64","setId":"0"}' from users where username = $1`,
      [alice],
    );

    await b.goto('/communaute');
    await expect(b.getByTestId('feed-set_complete')).toContainText('Nintendo 64');
    const hof = b.getByTestId('feed-drop_hof');
    await expect(hof).toContainText(alice);
    await hof.getByTestId('react-fire').click();
    await expect(hof.getByTestId('react-fire')).toHaveAttribute('aria-pressed', 'true');
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/feed-${vp.name}.png`, fullPage: true });
    await b.getByTestId('feed-scope-global').click();
    await expect(b).toHaveURL(/fil=global/);
    await expect(b.getByTestId('feed-set_complete')).toHaveCount(0);
    await expect(b.getByTestId('feed-drop_hof').first()).toBeVisible();

    // Alice voit la réaction (compteur) et en est prévenue.
    await a.goto('/communaute');
    await expect(a.getByTestId('feed-drop_hof').getByTestId('react-fire')).toContainText('1');
    await expect(a.getByTestId('notif-count')).toBeVisible();
    await ctxA.close();
    await ctxB.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`clan (${vp.name}) : création, adhésion, objectifs, coffre, fiche`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    const ctxA = await browser.newContext({ viewport: vp });
    const a = await ctxA.newPage();
    const alice = await player(a, baseURL!, 3);
    // Création : compte de plus de 7 jours.
    await pool.query(
      `update users set created_at = now() - interval '30 days' where username = $1`,
      [alice],
    );
    const tag = `T${Math.floor(Math.random() * 900 + 100)}`;
    const name = `Clan ${tag}`;
    await a.goto('/clan');
    await a.getByTestId('clan-create-open').click();
    const form = a.getByTestId('clan-create');
    await form.getByLabel('Nom').fill(name);
    await form.getByLabel('Tag (3 ou 4 caractères)').fill(tag);
    await form.getByTestId('emblem-dragon').click();
    await form.getByRole('radio', { name: 'Couleur #FF8A3D' }).click();
    await form.getByTestId('clan-motto').selectOption('retro');
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/clan-create-${vp.name}.png`, fullPage: true });
    await form.getByRole('button', { name: 'Créer' }).click();
    await expect(a.getByTestId('clan-head')).toContainText(name);
    await expect(a.getByTestId('clan-objectives').locator('li')).toHaveCount(3);

    // Bruno trouve le clan et le rejoint.
    const ctxB = await browser.newContext({ viewport: vp });
    const b = await ctxB.newPage();
    const bruno = await player(b, baseURL!, 3);
    await b.goto('/clan');
    await b.getByLabel('Nom ou tag du clan').fill(tag);
    await b.getByTestId(`clan-join-${tag}`).click();
    await expect(b.getByTestId('clan-head')).toContainText(name);

    // Semaine passée : un objectif rempli et la participation d'Alice → coffre ouvrable.
    await pool.query(
      `insert into clan_objectives (clan_id, week, idx, type, target, progress, completed_at)
       select c.id, to_char(date_trunc('week', now() at time zone 'Europe/Paris') - interval '7 days', 'YYYY-MM-DD'),
              0, 'packs_opened', 10, 10, now() - interval '7 days'
       from clans c where c.tag = $1`,
      [tag],
    );
    await pool.query(
      `insert into clan_contributions (clan_id, week, user_id, points)
       select c.id, to_char(date_trunc('week', now() at time zone 'Europe/Paris') - interval '7 days', 'YYYY-MM-DD'), u.id, 12
       from clans c, users u where c.tag = $1 and u.username = $2`,
      [tag, alice],
    );
    await pool.query(
      `update clan_members set joined_at = now() - interval '20 days' where user_id = (select id from users where username = $1)`,
      [alice],
    );
    await a.reload();
    await expect(a.getByTestId('clan-members')).toContainText(bruno);
    await a.getByTestId('clan-chest-open').click();
    await expect(a.getByTestId('clan-chest-result')).toContainText('+30 éclats');
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/clan-${vp.name}.png`, fullPage: true });

    // Fiche publique et codex du clan.
    await b.goto(`/clans/${tag}`);
    await expect(b.getByTestId('clan-codex')).toContainText('Cartes');
    await b.evaluate(() => document.fonts.ready);
    await b.screenshot({ path: `captures/clan-public-${vp.name}.png`, fullPage: true });
    await b.goto(`/joueur/${alice}`);
    await expect(b.getByTestId('profile-clan')).toContainText(tag);
    await pool.query(`delete from clans where tag = $1`, [tag]);
    await ctxA.close();
    await ctxB.close();
  });
}

for (const vp of VIEWPORTS) {
  test(`photo de profil (${vp.name}) : une carte, une image importée, onglet Profil`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({ viewport: vp });
    const a = await ctx.newPage();
    const alice = await player(a, baseURL!, 6);

    // L'onglet Profil ouvre son profil ; les paramètres sont à part.
    await a.goto('/');
    if (vp.name === 'mobile')
      await a.getByTestId('tabbar').getByRole('link', { name: 'Profil' }).click();
    else await a.getByTestId('sidebar').getByRole('link', { name: 'Profil' }).click();
    await expect(a).toHaveURL(new RegExp(`/joueur/${alice}$`));
    await a.getByTestId('profile-settings').click();
    await expect(a.getByRole('heading', { name: 'Paramètres' })).toBeVisible();
    await a.getByTestId('settings-profile-link').click();
    await expect(a).toHaveURL(new RegExp(`/joueur/${alice}$`));

    // Une carte comme photo : sa jaquette.
    await a.getByTestId('profile-edit').click();
    await a.getByTestId('avatar-source-card').click();
    await a.getByTestId('avatar-cards').locator('.pxcard').first().click();
    await expect(a.getByTestId('avatar-block').locator('.px-avatar--image img')).toBeVisible();
    await a.getByTestId('profile-save').click();
    await expect(a.getByText('Profil enregistré')).toBeVisible();
    await a.goto(`/joueur/${alice}`);
    await expect(a.getByTestId('profile').locator('.px-avatar--image img')).toBeVisible();

    // Image importée : en attente de validation, visible par son auteur.
    await a.goto('/profil');
    await a.getByTestId('avatar-source-upload').click();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await a
      .getByTestId('avatar-file')
      .setInputFiles({ name: 'moi.png', mimeType: 'image/png', buffer: png });
    await expect(a.getByTestId('avatar-pending')).toBeVisible();
    await a.evaluate(() => document.fonts.ready);
    await a.screenshot({ path: `captures/profile-photo-${vp.name}.png`, fullPage: true });
    await a.goto(`/joueur/${alice}`);
    await expect(a.getByTestId('profile').locator('.px-avatar--image img')).toHaveAttribute(
      'src',
      /\/api\/avatars\/\d+$/,
    );
    await a.screenshot({ path: `captures/profile-self-${vp.name}.png` });
    await ctx.close();
  });
}

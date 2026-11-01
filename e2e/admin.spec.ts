import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { totpCode, totpStep } from '../apps/api/src/auth/totp';
import { staffSession } from './staff';

/**
 * Dashboard admin (partie B, http://localhost:5187/admin/ en dev) : connexion avec la double
 * authentification (enrôlement, codes de secours), recherche globale Ctrl+K. Captures desktop,
 * tablette et mobile. Comptes supprimés à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const ADMIN = process.env.E2E_ADMIN_URL ?? 'http://localhost:5187/admin/';
const created: number[] = [];
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.end();
});

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablette', width: 1024, height: 768 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

async function staffAccount(page: Page, role: string) {
  const id = randomUUID().slice(0, 8);
  const username = `staff_${id}`;
  const email = `${username}@example.fr`;
  const res = await page.request.post('http://localhost:5186/api/auth/register', {
    headers: {
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.81.${Math.floor(Math.random() * 250)}`,
    },
    data: {
      username,
      email,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  await pool.query(`update users set role = $2 where id = $1`, [userId, role]);
  return { userId, username, email };
}

/** Connexion complète : mot de passe, enrôlement TOTP, codes de secours. */
async function login(page: Page, email: string) {
  await page.goto(ADMIN);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mot de passe').fill('motdepasse-solide-42');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('button', { name: 'Activer la double authentification' }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByTestId('totp-code').fill(totpCode(secret, totpStep(new Date())));
  await page.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByTestId('admin-recovery').locator('li')).toHaveCount(10);
  return secret;
}

test('connexion avec double authentification, recherche globale', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: VIEWPORTS[0] });
  const page = await ctx.newPage();
  const staff = await staffAccount(page, 'admin');
  // Mot de passe seul : rien d'accessible.
  await page.goto(ADMIN);
  await page.getByLabel('Email').fill(staff.email);
  await page.getByLabel('Mot de passe').fill('motdepasse-solide-42');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(
    page.getByRole('button', { name: 'Activer la double authentification' }),
  ).toBeVisible();
  const blocked = await page.request.get(`${ADMIN.replace(/admin\/$/, '')}api/admin/home`);
  expect(blocked.status()).toBe(401);
  await page.screenshot({ path: 'captures/admin-login-desktop.png' });

  await page.getByRole('button', { name: 'Activer la double authentification' }).click();
  await expect(page.getByTestId('admin-enroll').locator('img.qr')).toBeVisible();
  await page.screenshot({ path: 'captures/admin-enroll-desktop.png' });
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByTestId('totp-code').fill(totpCode(secret, totpStep(new Date())));
  await page.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByTestId('admin-recovery').locator('li')).toHaveCount(10);
  await page.getByRole('button', { name: 'C’est noté, entrer' }).click();
  await expect(page.getByTestId('admin-home')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/admin-home-desktop.png', fullPage: true });

  // Recherche globale : Ctrl+K, le joueur, Entrée.
  await page.keyboard.press('Control+k');
  await page.getByTestId('search-input').fill(staff.username);
  const hit = page.getByRole('option').first();
  await expect(hit).toContainText(staff.username);
  await page.screenshot({ path: 'captures/admin-search-desktop.png' });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/admin/joueurs/${staff.userId}$`));
  await ctx.close();
});

for (const vp of VIEWPORTS.slice(1)) {
  test(`accueil du dashboard (${vp.name})`, async ({ browser }) => {
    test.setTimeout(90_000);
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const staff = await staffAccount(page, 'moderator');
    await login(page, staff.email);
    await page.getByRole('button', { name: 'C’est noté, entrer' }).click();
    await expect(page.getByTestId('admin-home')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/admin-home-${vp.name}.png`, fullPage: true });
    // Modérateur : pas d'économie dans le menu.
    if (vp.name === 'mobile') await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('link', { name: 'Économie' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Modération' })).toBeVisible();
    await page.screenshot({ path: `captures/admin-menu-${vp.name}.png` });
    await ctx.close();
  });
}

for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
  test(`joueurs (${vp.name}) : fiche, bannir un compte, sanctionner un groupe`, async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const admin = await staffAccount(page, 'admin');
    await staffSession(pool, ctx, admin.userId);
    const a = await staffAccount(page, 'player');
    const b = await staffAccount(page, 'player');
    const discordId = String(Date.now());
    await pool.query(`insert into discord_accounts (discord_id, username) values ($1, 'dc_e2e')`, [
      discordId,
    ]);
    await pool.query(
      `insert into discord_links (discord_id, user_id, is_primary) values ($1, $2, true), ($1, $3, false)`,
      [discordId, a.userId, b.userId],
    );
    // Un pack classique déjà ouvert : taux de drop dans la fiche.
    await pool.query(
      `insert into pack_openings (user_id, pack_type_id, idempotency_key, cards)
       select $1, id, gen_random_uuid(),
         '[{"rarity":"starter"},{"rarity":"starter"},{"rarity":"bonus"},{"rarity":"combo"},{"rarity":"hof"}]'::jsonb
       from pack_types where code = 'standard'`,
      [a.userId],
    );
    try {
      await page.goto(`${ADMIN}joueurs?recherche=${a.username}`);
      await page.getByRole('link', { name: a.username }).click();
      const sheet = page.getByTestId('player-sheet');
      await expect(sheet).toContainText('Comptes liés');
      await expect(sheet).toContainText(b.username);
      await expect(page.getByTestId('player-drops')).toContainText('Pack classique · 5 cartes');
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `captures/admin-player-${vp.name}.png`, fullPage: true });
      if (vp.name === 'mobile') {
        // Mobile : lecture seule, pas de bouton d'action.
        await expect(page.getByTestId('player-ban')).toBeHidden();
        return;
      }
      // Bannir un compte : raison, puis le pseudo à recopier.
      await page.getByTestId('player-reason').fill('test de bannissement');
      await page.getByTestId('player-ban').click();
      await expect(page.getByTestId('confirm-ok')).toBeDisabled();
      await page.getByTestId('confirm-type').fill(b.username);
      await expect(page.getByTestId('confirm-ok')).toBeDisabled();
      await page.getByTestId('confirm-type').fill(a.username);
      await page.screenshot({ path: `captures/admin-confirm-${vp.name}.png` });
      await page.getByTestId('confirm-ok').click();
      await expect(sheet).toContainText('banni');
      await page.getByTestId('player-reason').fill('erreur de test');
      await page.getByRole('button', { name: 'Débannir' }).click();
      await expect(page.getByRole('button', { name: 'Bannir ce compte' })).toBeVisible();

      // Sanction du groupe depuis la page Discord et Twitch.
      await page.getByRole('link', { name: /Actions sur le groupe/ }).click();
      await page.getByRole('button', { name: a.username }).click();
      const detail = page.getByTestId('admin-links-detail');
      await detail.getByLabel('Raison (obligatoire, au journal)').fill('mule avérée (test)');
      await page.getByTestId('sanction-group').click();
      await page.getByTestId('confirm-type').fill(a.username);
      await page.getByTestId('confirm-ok').click();
      await expect(detail).toContainText('Banni le');
      const { rows } = await pool.query<{ n: number }>(
        `select count(*)::int as n from users where id = any($1) and banned_at is not null`,
        [[a.userId, b.userId]],
      );
      expect(rows[0]!.n).toBe(2);
    } finally {
      await pool.query(`delete from discord_accounts where discord_id = $1`, [discordId]);
    }
    await ctx.close();
  });
}

test('Discord : aperçu puis application de la création du serveur (bot simulé)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: VIEWPORTS[0] });
  const page = await ctx.newPage();
  const admin = await staffAccount(page, 'admin');
  await staffSession(pool, ctx, admin.userId);
  // Bot simulé : son API de contrôle répond par l'intermédiaire de l'API admin.
  const modes: string[] = [];
  await page.route('**/api/admin/discord/bot', (route) =>
    route.fulfill({
      json: {
        configured: true,
        online: true,
        latencyMs: 38,
        guild: 'Pixpedia (test)',
        lastErrors: [],
      },
    }),
  );
  await page.route('**/api/admin/discord/setup', async (route) => {
    const { mode } = route.request().postDataJSON() as { mode: string };
    modes.push(mode);
    await route.fulfill({
      json: {
        summary: mode === 'apply' ? '9 créés, 2 laissés tels quels' : '9 à créer, 2 déjà là',
        changes: [
          { kind: 'role', name: 'Joueur vérifié', action: 'create' },
          { kind: 'role', name: 'Testeur S0', action: 'create' },
          { kind: 'category', name: '📌 Bienvenue', action: 'keep' },
          { kind: 'channel', name: '#règles', action: 'keep' },
          { kind: 'channel', name: '#drops', action: 'create' },
          {
            kind: 'channel',
            name: '#hall-of-fame',
            action: 'create',
            detail: 'écrit par le bot seulement',
          },
          { kind: 'channel', name: '#bugs', action: 'create', detail: 'forum, 7 tags' },
          { kind: 'permission', name: '🧪 Bêta', action: 'create', detail: 'Testeur S0 seulement' },
          {
            kind: 'message',
            name: 'Pixpedia ne te demandera jamais ton mot de passe',
            action: 'create',
          },
          { kind: 'automod', name: 'Liens hors salons autorisés', action: 'create' },
          { kind: 'automod', name: 'Mentions de masse', action: 'create' },
        ],
      },
    });
  });
  await page.goto(`${ADMIN}discord?onglet=serveur`);
  await expect(page.getByTestId('bot-state')).toContainText('Bot en ligne');
  await page.getByRole('button', { name: 'Aperçu' }).click();
  await expect(page.getByTestId('setup-changes').locator('tbody tr')).toHaveCount(11);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/admin-discord-setup-desktop.png', fullPage: true });
  await page.getByRole('button', { name: 'Appliquer' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('discord-setup')).toContainText('Appliqué : 9 créés');
  expect(modes).toEqual(['preview', 'apply']);

  // Annonce : aperçu en direct.
  await page.getByRole('button', { name: 'Annonces' }).click();
  await page.getByLabel('Titre').fill('La saison 1 arrive');
  await page.getByLabel('Message').fill('Rendez-vous lundi à 18 h pour PRESS START.');
  await expect(page.getByTestId('announce-preview')).toContainText('La saison 1 arrive');
  await page.screenshot({ path: 'captures/admin-discord-announce-desktop.png', fullPage: true });
  // Brouillon (01/11) : enregistré, listé, rechargé avec le rappel des lots.
  await page.getByTestId('announce-save-draft').click();
  const drafts = page.getByTestId('announce-drafts');
  await expect(drafts).toContainText('La saison 1 arrive');
  await page.getByLabel('Titre').fill('');
  await drafts
    .locator('li', { hasText: 'La saison 1 arrive' })
    .getByRole('button', { name: 'Charger' })
    .click();
  await expect(page.getByLabel('Titre')).toHaveValue('La saison 1 arrive');
  await page.screenshot({ path: 'captures/admin-announce-drafts-desktop.png', fullPage: true });
  await drafts
    .locator('li', { hasText: 'La saison 1 arrive' })
    .getByRole('button', { name: 'Supprimer' })
    .click();
  await expect(drafts.locator('li', { hasText: 'La saison 1 arrive' })).toHaveCount(0);
  await ctx.close();
});

test('catalogue, économie (diff avant enregistrement), duel', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: VIEWPORTS[0] });
  const page = await ctx.newPage();
  const admin = await staffAccount(page, 'admin');
  await staffSession(pool, ctx, admin.userId);
  const before = (
    await pool.query<{ value: unknown }>(
      `select value from economy_config where season_id is null and key = 'linkedAccounts'`,
    )
  ).rows[0]?.value;
  try {
    await page.goto(`${ADMIN}catalogue`);
    await expect(page.getByTestId('catalogue-games').locator('tbody tr').first()).toBeVisible();
    await page.getByLabel('Chercher un jeu').fill('zelda');
    await page.getByRole('button', { name: 'Chercher', exact: true }).click();
    await page
      .getByTestId('catalogue-games')
      .locator('tbody tr')
      .first()
      .getByRole('button')
      .click();
    await expect(page.getByTestId('catalogue-game')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: 'captures/admin-catalogue-desktop.png', fullPage: true });

    await page.goto(`${ADMIN}economie`);
    await page.getByRole('button', { name: 'linkedAccounts' }).click();
    const editor = page.getByTestId('economy-editor');
    const value = JSON.parse(await editor.locator('textarea').inputValue()) as {
      maxAccounts: number;
    };
    await editor.locator('textarea').fill(JSON.stringify({ ...value, maxAccounts: 4 }, null, 2));
    await editor.getByLabel('Raison (au journal)').fill('test e2e');
    await editor.getByRole('button', { name: 'Voir le diff et enregistrer' }).click();
    const dialog = page.getByTestId('confirm-dialog');
    await expect(dialog.locator('.diff-add')).toContainText('"maxAccounts": 4');
    await page.screenshot({ path: 'captures/admin-economy-diff-desktop.png' });
    await page.getByTestId('confirm-ok').click();
    await expect(page.getByText('linkedAccounts enregistré')).toBeVisible();
    await page.getByRole('button', { name: 'Historique' }).click();
    await expect(page.getByTestId('economy-history')).toContainText('test e2e');

    await page.goto(`${ADMIN}duel`);
    await expect(page.getByTestId('duel-page')).toContainText('Par famille');
    await page.screenshot({ path: 'captures/admin-duel-desktop.png', fullPage: true });
  } finally {
    // La base de dev revient comme avant.
    if (before === undefined) {
      await pool.query(
        `delete from economy_config where season_id is null and key = 'linkedAccounts'`,
      );
    } else {
      await pool.query(
        `update economy_config set value = $1 where season_id is null and key = 'linkedAccounts'`,
        [JSON.stringify(before)],
      );
    }
    await pool.query(`delete from economy_config_history where reason = 'test e2e'`);
  }
  await ctx.close();
});

test('bêta, configuration (bandeau du jeu), statistiques, journal', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: VIEWPORTS[0] });
  const page = await ctx.newPage();
  const admin = await staffAccount(page, 'admin');
  await staffSession(pool, ctx, admin.userId);
  const email = `attente_${randomUUID().slice(0, 8)}@example.fr`;
  const note = `e2e ${randomUUID().slice(0, 6)}`;
  try {
    // Liste d'attente depuis la page d'inscription du jeu (pas de code dans l'adresse).
    const game = await ctx.newPage();
    await game.goto('http://localhost:5186/inscription');
    const wait = game.getByTestId('waitlist');
    if (await wait.isVisible().catch(() => false)) {
      await wait.getByLabel('Email').fill(email);
      await wait.getByRole('button').click();
      await expect(game.getByTestId('waitlist-done')).toBeVisible();
    } else {
      // Dev en inscription libre : même route que le formulaire.
      expect(
        (
          await game.request.post('http://localhost:5186/api/beta/waitlist', { data: { email } })
        ).ok(),
      ).toBe(true);
    }

    await page.goto(`${ADMIN}beta`);
    await page.getByLabel('Pour qui').fill(note);
    await page.getByRole('button', { name: 'Créer un code' }).click();
    const row = page.getByTestId('beta-codes').locator('tr', { hasText: note });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Désactiver' }).click();
    await page.getByTestId('confirm-ok').click();
    await expect(row).toContainText('désactivé');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: 'captures/admin-beta-desktop.png', fullPage: true });
    await page.getByRole('button', { name: 'Liste d’attente' }).click();
    const waitRow = page.getByTestId('beta-waitlist').locator('tr', { hasText: email });
    await waitRow.getByRole('button', { name: 'Inviter' }).click();
    await expect(waitRow.locator('code')).toContainText('PIX-');

    await page.goto(`${ADMIN}configuration`);
    const cfg = page.getByTestId('site-config');
    await cfg.getByLabel('Afficher le bandeau').check();
    await cfg.getByLabel('Message de maintenance').fill('Maintenance e2e ce soir.');
    await cfg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(cfg.getByText('Message de maintenance enregistré.')).toBeVisible();
    await page.screenshot({ path: 'captures/admin-config-desktop.png', fullPage: true });
    await game.goto('http://localhost:5186/');
    await expect(game.getByTestId('maintenance-banner')).toContainText('Maintenance e2e ce soir.');
    await game.screenshot({ path: 'captures/game-maintenance-desktop.png' });

    await page.goto(`${ADMIN}statistiques`);
    await expect(page.getByTestId('stats-page').locator('figure').first()).toBeVisible();
    await page.getByRole('button', { name: '7 jours' }).click();
    await page.screenshot({ path: 'captures/admin-stats-desktop.png', fullPage: true });

    await page.goto(`${ADMIN}journal`);
    await page.getByLabel('Auteur').fill(admin.username);
    await page.getByRole('button', { name: 'Filtrer' }).click();
    await expect(page.getByTestId('journal').locator('tbody tr').first()).toContainText(
      admin.username,
    );
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    expect((await dl).suggestedFilename()).toBe('journal.csv');
    await page.screenshot({ path: 'captures/admin-journal-desktop.png', fullPage: true });
  } finally {
    // La base de dev revient comme avant.
    await pool.query(`delete from site_settings where key = 'maintenance'`);
    await pool.query(`delete from invite_codes where note = $1 or note like $2`, [
      note,
      `%${email}`,
    ]);
    await pool.query(`delete from beta_waitlist where email = $1`, [email]);
    await ctx.close();
  }
});

for (const vp of VIEWPORTS.slice(1)) {
  test(`nouvelles pages du dashboard (${vp.name}) : statistiques, configuration, journal, bêta`, async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const admin = await staffAccount(page, 'admin');
    await staffSession(pool, ctx, admin.userId);
    for (const [path, testId] of [
      ['statistiques', 'stats-page'],
      ['configuration', 'site-config'],
      ['journal', 'journal'],
      ['beta', 'beta-codes'],
    ] as const) {
      await page.goto(`${ADMIN}${path}`);
      await expect(page.getByTestId(testId)).toBeVisible();
      // Pas de défilement horizontal de la page (les tableaux défilent dans leur cadre).
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        vp.width,
      );
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `captures/admin-${path}-${vp.name}.png`, fullPage: true });
    }
    await ctx.close();
  });
}

test('retours (D6) : Discord et jeu dans la même liste, capture, statut, fusion', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: VIEWPORTS[0] });
  const page = await ctx.newPage();
  const admin = await staffAccount(page, 'admin');
  await staffSession(pool, ctx, admin.userId);
  const thread = String(Date.now());
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const { rows } = await pool.query<{ id: string }>(
    `insert into feedback (kind, message, title, tags, source, discord_user_id, discord_username, discord_thread_id)
     values ('bug', 'Rien ne se passe au toucher.', 'Le pack ne s’ouvre pas', '{iPhone,packs}', 'discord', '42', 'alice', $1),
            ('bug', 'Même chose ici.', 'Pack bloqué', '{iPhone}', 'discord', '43', 'bruno', $2)
     returning id`,
    [thread, `${thread}1`],
  );
  const [a, b] = rows.map((r) => Number(r.id));
  await pool.query(
    `insert into feedback_attachments (feedback_id, name, mime, size, data) values ($1, 'a.png', 'image/png', $2, $3)`,
    [a, png.length, png],
  );
  try {
    await page.goto(`${ADMIN}beta`);
    await page.getByRole('button', { name: 'Retours des testeurs' }).click();
    const first = page.getByTestId(`feedback-${a}`);
    await expect(first).toContainText('Discord');
    await expect(first).toContainText('Le pack ne s’ouvre pas');
    await expect(first.locator('.feedback-shots img')).toBeVisible();
    await first.getByTestId(`feedback-status-${a}`).selectOption('in_progress');
    await expect(first.getByTestId(`feedback-status-${a}`)).toHaveValue('in_progress');
    const second = page.getByTestId(`feedback-${b}`);
    await second.getByTestId(`feedback-merge-${b}`).click();
    await second.getByLabel('Fusionner avec le n°').fill(String(a));
    await second.getByRole('button', { name: 'Fusionner' }).click();
    await expect(page.getByTestId(`feedback-${b}`)).toContainText(`Doublon du retour n° ${a}`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: 'captures/admin-feedback-discord.png', fullPage: true });
    // Le bot est prévenu (tag du post, réponse dans le fil).
    const { rows: hooks } = await pool.query(
      `select payload->>'status' as status from bot_webhooks
       where event = 'feedback_status' and payload->>'threadId' in ($1, $2) order by id`,
      [thread, `${thread}1`],
    );
    expect(hooks.map((h) => h.status)).toEqual(['in_progress', 'duplicate']);
  } finally {
    await pool.query(`delete from bot_webhooks where payload->>'threadId' in ($1, $2)`, [
      thread,
      `${thread}1`,
    ]);
    await pool.query(`delete from feedback where id = any($1::bigint[])`, [[a, b]]);
    await ctx.close();
  }
});

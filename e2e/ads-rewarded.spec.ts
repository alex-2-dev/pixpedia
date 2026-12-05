import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { createDb } from '../packages/db/src/index';

/**
 * Pub récompensée (chantier C1.4, types du 27/11) : bouton seulement après le consentement, pub
 * (faux GPT qui émet prêt → récompense → fermée), +1 pack au stock, plafond réglé à 2 par jour le
 * temps du test, puis le double des éclats de connexion. Accueil (05/12) : l'offre de pack ne
 * s'affiche que stock vide, à côté de l'achat en éclats. Délai minimal réglé à 5 s. Captures
 * mobile et desktop.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
const FLAGS = ['FEATURE_ADS', 'FEATURE_REWARDED_ADS', 'FEATURE_ECONOMY'];
const before = new Map<string, boolean | null>();

test.beforeAll(async () => {
  for (const f of FLAGS) {
    const { rows } = await pool.query<{ enabled: boolean }>(
      `select enabled from feature_flags where key = $1`,
      [f],
    );
    before.set(f, rows[0]?.enabled ?? null);
    await pool.query(
      `insert into feature_flags (key, enabled) values ($1, true) on conflict (key) do update set enabled = true`,
      [f],
    );
  }
  await pool.query(
    `insert into economy_config (key, value, season_id) values ('ads.rewarded', '{"perDay":2,"minSeconds":5}', null)`,
  );
  await new Promise((r) => setTimeout(r, 6000));
});
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.query(`delete from economy_config where key = 'ads.rewarded' and season_id is null`);
  for (const [f, v] of before)
    await pool.query(
      v === null
        ? `delete from feature_flags where key = $1`
        : `update feature_flags set enabled = $2 where key = $1`,
      v === null ? [f] : [f, v],
    );
  await pool.end();
});

test('regarder une pub : +1 pack, puis plafond de 2 par jour', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as unknown as { __tcfapi: unknown }).__tcfapi = (
      cmd: string,
      _v: number,
      cb: (d: unknown, ok: boolean) => void,
    ) => {
      if (cmd === 'addEventListener')
        cb(
          {
            gdprApplies: true,
            eventStatus: 'useractioncomplete',
            purpose: { consents: { 1: true, 3: true, 4: true } },
            vendor: { consents: { 755: true } },
          },
          true,
        );
    };
  });
  await page.route(/securepubads\.g\.doubleclick\.net\/tag\/js\/gpt\.js/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        const listeners = {};
        const pubads = {
          setPrivacySettings() {}, enableSingleRequest() {},
          addEventListener(e, cb) { (listeners[e] ||= []).push(cb); },
          removeEventListener(e, cb) { listeners[e] = (listeners[e] || []).filter((x) => x !== cb); },
        };
        const emit = (e, ev) => (listeners[e] || []).slice().forEach((cb) => cb(ev));
        const gt = window.googletag;
        gt.pubads = () => pubads;
        gt.enableServices = () => {};
        gt.enums = { OutOfPageFormat: { REWARDED: 'REWARDED' } };
        gt.defineSlot = () => ({ addService() { return this; } });
        gt.defineOutOfPageSlot = () => ({ addService() { return this; } });
        gt.display = (slot) => {
          if (typeof slot === 'string') return;
          setTimeout(() => emit('rewardedSlotReady', { slot, makeRewardedVisible() { window.__rewardShown = true; } }), 200);
          setTimeout(() => emit('rewardedSlotGranted', { slot }), 1000);
          setTimeout(() => emit('rewardedSlotClosed', { slot }), 1200);
        };
        gt.destroySlots = () => {};
        const queued = gt.cmd; gt.cmd = { push: (f) => f() }; queued.forEach((f) => f());
      `,
    }),
  );
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.88.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `recomp_${id}`,
      email: `recomp_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  const packs = async () =>
    (
      await pool.query<{ n: number }>(`select packs_available as n from users where id = $1`, [
        userId,
      ])
    ).rows[0]!.n;
  const emptyStock = () =>
    pool.query(`update users set packs_available = 0 where id = $1`, [userId]);

  // Stock non vide : pas d'offre de pack (rien d'inutile à l'écran).
  await page.goto('/');
  await expect(page.getByTestId('rewarded-ad-login_double')).toBeVisible();
  await expect(page.getByTestId('rewarded-ad')).toHaveCount(0);

  // Stock vide : l'offre pub est dans la même rangée que l'achat en éclats.
  const box = page.getByTestId('rewarded-ad');
  for (let i = 1; i <= 2; i++) {
    await emptyStock();
    await page.goto('/');
    const offers = page.getByTestId('pack-offers');
    await expect(offers.getByTestId('buy-standard')).toBeVisible();
    await expect(offers.getByTestId('rewarded-ad')).toBeVisible();
    if (i === 1) {
      await offers.scrollIntoViewIfNeeded();
      await page.screenshot({ path: 'captures/pub-recompensee-mobile.png' });
      await page.setViewportSize({ width: 1280, height: 900 });
      await offers.scrollIntoViewIfNeeded();
      await page.screenshot({ path: 'captures/pub-recompensee-desktop.png' });
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await box.getByRole('button', { name: 'Regarder une pub' }).click();
    await expect(box).toContainText('+1 pack classique ajouté', { timeout: 15_000 });
    expect(await packs()).toBe(1);
  }
  // Plafond du jour atteint (2 pendant le test) : l'offre disparaît, l'achat en éclats reste.
  await emptyStock();
  await page.goto('/');
  await expect(page.getByTestId('buy-standard')).toBeVisible();
  await expect(page.getByTestId('rewarded-ad')).toHaveCount(0);

  // Doubler les éclats de connexion du jour (27/11) : une fois, puis le bloc disparaît.
  const shards = async () =>
    (await pool.query<{ n: number }>(`select shards as n from users where id = $1`, [userId]))
      .rows[0]!.n;
  const login = page.getByTestId('rewarded-ad-login_double');
  await expect(login).toBeVisible();
  await expect(page.getByTestId('pack-offers')).toContainText('Avec tes éclats');
  const before = await shards();
  const { rows } = await pool.query<{ s: number }>(
    `select shards as s from daily_logins where user_id = $1`,
    [userId],
  );
  await login.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'captures/pub-recompensee-connexion-mobile.png' });
  await login.getByRole('button', { name: 'Regarder une pub' }).click();
  await expect(login).toContainText('Éclats de connexion doublés', { timeout: 15_000 });
  expect(await shards()).toBe(before + rows[0]!.s);
});

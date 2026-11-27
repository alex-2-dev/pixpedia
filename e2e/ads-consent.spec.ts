import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Request } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Publicités (chantier C1.2) : AUCUNE requête publicitaire avant le choix du joueur ; après un
 * refus, aucune ; après un accord, GPT chargé avec le signal mineur (âge inconnu = mineur).
 * La CMP est remplacée par une fausse `__tcfapi` (aucun compte Google en dev).
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
let flagBefore: boolean | null = null;
const AD_HOSTS =
  /securepubads\.g\.doubleclick\.net|googlesyndication\.com|doubleclick\.net|fundingchoicesmessages/;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  const { rows } = await pool.query<{ enabled: boolean }>(
    `select enabled from feature_flags where key = 'FEATURE_ADS'`,
  );
  flagBefore = rows[0]?.enabled ?? null;
  await pool.query(
    `insert into feature_flags (key, enabled) values ('FEATURE_ADS', true) on conflict (key) do update set enabled = true`,
  );
});
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  await pool.query(
    flagBefore === null
      ? `delete from feature_flags where key = 'FEATURE_ADS'`
      : `update feature_flags set enabled = $1 where key = 'FEATURE_ADS'`,
    flagBefore === null ? [] : [flagBefore],
  );
  await pool.end();
});

async function login(page: Page) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.86.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `pub_${id}`,
      email: `pub_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  const userId = (await res.json()).user.id as number;
  created.push(userId);
  return userId;
}

/** Fausse CMP : `choice` = null (pas encore de choix), 'refuse' ou 'accept'. */
async function fakeCmp(page: Page, choice: null | 'refuse' | 'accept') {
  await page.addInitScript((c) => {
    const consents = c === 'accept' ? { 1: true, 3: true, 4: true } : {};
    (window as unknown as { __tcfapi: unknown }).__tcfapi = (
      cmd: string,
      _v: number,
      cb: (d: unknown, ok: boolean) => void,
    ) => {
      if (cmd !== 'addEventListener') return;
      cb(
        {
          gdprApplies: true,
          eventStatus: c ? 'useractioncomplete' : 'cmpuishown',
          purpose: { consents },
          vendor: { consents: c === 'accept' ? { 755: true } : {} },
        },
        true,
      );
    };
  }, choice);
}

/** GPT remplacé par une version qui note les réglages (aucune vraie pub en test). */
async function fakeGpt(page: Page) {
  await page.route(/securepubads\.g\.doubleclick\.net\/tag\/js\/gpt\.js/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        window.__gpt = { privacy: null, slots: [] };
        const pubads = { setPrivacySettings: (s) => { window.__gpt.privacy = s; }, enableSingleRequest() {}, addEventListener() {} };
        const gt = window.googletag;
        gt.pubads = () => pubads;
        gt.enableServices = () => {};
        gt.defineSlot = (unit, sizes, id) => { window.__gpt.slots.push(unit); return { addService() { return this; } }; };
        gt.display = () => {};
        gt.destroySlots = () => {};
        const queued = gt.cmd; gt.cmd = { push: (f) => f() }; queued.forEach((f) => f());
      `,
    }),
  );
}

function watchAds(page: Page) {
  const hits: string[] = [];
  page.on('request', (r: Request) => {
    if (AD_HOSTS.test(r.url())) hits.push(r.url());
  });
  return hits;
}

test('pas encore de choix : place réservée, aucune requête publicitaire', async ({ page }) => {
  await fakeCmp(page, null);
  const hits = watchAds(page);
  await login(page);
  await page.goto('/');
  const slot = page.getByTestId('ad-slot-home');
  await expect(slot).toHaveAttribute('data-ad-state', 'waiting');
  await page.waitForTimeout(1500);
  expect(hits).toEqual([]);
  expect(
    (await page.context().cookies())
      .map((c) => c.name)
      .filter((n) => /^(IDE|__gads|__gpi|DSID)$/.test(n)),
  ).toEqual([]);
});

test('refus : aucune requête publicitaire', async ({ page }) => {
  await fakeCmp(page, 'refuse');
  const hits = watchAds(page);
  await login(page);
  await page.goto('/');
  await expect(page.getByTestId('ad-slot-home')).toHaveAttribute('data-ad-state', 'refused');
  await page.waitForTimeout(1500);
  expect(hits).toEqual([]);
});

test('accord : GPT chargé, non personnalisé et signal mineur (âge inconnu)', async ({ page }) => {
  await fakeCmp(page, 'accept');
  await fakeGpt(page);
  const hits = watchAds(page);
  await login(page);
  await page.goto('/');
  await expect(page.getByTestId('ad-slot-home')).toHaveAttribute('data-ad-state', 'served');
  expect(hits.some((u) => u.includes('gpt.js'))).toBe(true);
  const gpt = await page.evaluate(
    () => (window as unknown as { __gpt: { privacy: unknown; slots: string[] } }).__gpt,
  );
  expect(gpt.privacy).toEqual({
    nonPersonalizedAds: true,
    underAgeOfConsent: true,
    limitedAds: false,
  });
  expect(gpt.slots).toEqual(['/6355419/Travel/Europe']);
});

test('adulte déclaré qui accepte : personnalisé, pas de signal mineur', async ({ page }) => {
  await fakeCmp(page, 'accept');
  await fakeGpt(page);
  const userId = await login(page);
  await pool.query(`update users set birth_month = '1990-05-01' where id = $1`, [userId]);
  await page.goto('/');
  await expect(page.getByTestId('ad-slot-home')).toHaveAttribute('data-ad-state', 'served');
  const gpt = await page.evaluate(
    () => (window as unknown as { __gpt: { privacy: unknown } }).__gpt,
  );
  expect(gpt.privacy).toEqual({
    nonPersonalizedAds: false,
    underAgeOfConsent: false,
    limitedAds: false,
  });
});

test('lot FEATURE_ADS coupé : aucun emplacement, aucune requête', async ({ page }) => {
  await pool.query(`update feature_flags set enabled = false where key = 'FEATURE_ADS'`);
  try {
    await fakeCmp(page, 'accept');
    const hits = watchAds(page);
    await login(page);
    // Réglages en cache 5 s côté API : on laisse passer le cache avant d'ouvrir la page.
    await page.waitForTimeout(6000);
    await page.goto('/');
    await expect(page.locator('.pack-home')).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('ad-slot-home')).toHaveCount(0);
    expect(hits).toEqual([]);
  } finally {
    await pool.query(`update feature_flags set enabled = true where key = 'FEATURE_ADS'`);
  }
});

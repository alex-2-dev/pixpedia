import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Request } from '@playwright/test';
import { createDb } from '../packages/db/src/index';

/**
 * Publicités (chantier C1.3) : emplacements autorisés (accueil, classeur, classements) servis
 * sans faire sauter la page (CLS < 0,1) ; écrans interdits (ouverture, Octets, achats, CGV) :
 * aucun emplacement ni requête publicitaire, même après un accord. Fausse CMP et faux GPT qui
 * remplit l'emplacement après un délai, comme une vraie pub. Captures mobile et desktop.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const created: number[] = [];
const flagsBefore = new Map<string, boolean | null>();
const FLAGS = ['FEATURE_ADS', 'FEATURE_PAYMENTS', 'FEATURE_DUEL', 'FEATURE_SEASONS'];
const AD_HOSTS = /securepubads\.g\.doubleclick\.net|googlesyndication\.com|doubleclick\.net/;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of FLAGS) {
    const { rows } = await pool.query<{ enabled: boolean }>(
      `select enabled from feature_flags where key = $1`,
      [f],
    );
    flagsBefore.set(f, rows[0]?.enabled ?? null);
    await pool.query(
      `insert into feature_flags (key, enabled) values ($1, true) on conflict (key) do update set enabled = true`,
      [f],
    );
  }
  // Réglages en cache 5 s côté API (un autre fichier a pu couper un lot juste avant).
  await new Promise((r) => setTimeout(r, 6000));
});
test.afterAll(async () => {
  if (created.length) await pool.query(`delete from users where id = any($1::int[])`, [created]);
  for (const [f, v] of flagsBefore) {
    await pool.query(
      v === null
        ? `delete from feature_flags where key = $1`
        : `update feature_flags set enabled = $2 where key = $1`,
      v === null ? [f] : [f, v],
    );
  }
  await pool.end();
});

async function login(page: Page) {
  const id = randomUUID().slice(0, 8);
  const ip = `10.${Math.floor(Math.random() * 250)}.87.${Math.floor(Math.random() * 250)}`;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': ip });
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': ip },
    data: {
      username: `place_${id}`,
      email: `place_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  expect(res.ok()).toBe(true);
  created.push((await res.json()).user.id as number);
}

/** Fausse CMP (accord) et faux GPT qui remplit l'emplacement 800 ms plus tard. */
async function fakeAdStack(page: Page) {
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
    // Mesure des sauts de mise en page (CLS) depuis le chargement.
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
        if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.route(/securepubads\.g\.doubleclick\.net\/tag\/js\/gpt\.js/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        const pubads = { setPrivacySettings() {}, enableSingleRequest() {}, addEventListener() {} };
        const gt = window.googletag;
        gt.pubads = () => pubads;
        gt.enableServices = () => {};
        gt.defineSlot = (unit, sizes, id) => ({ addService() { return this; }, sizes, id });
        gt.display = (id) => setTimeout(() => {
          const box = document.getElementById(id);
          if (!box) return;
          const w = Math.min(box.clientWidth, 728);
          const h = parseInt(getComputedStyle(box).minHeight, 10) || 90;
          box.innerHTML = '<div data-fake-ad style="width:' + w + 'px;height:' + h + 'px;background:#3a3147"></div>';
        }, 1500);
        gt.destroySlots = () => {};
        const queued = gt.cmd; gt.cmd = { push: (f) => f() }; queued.forEach((f) => f());
      `,
    }),
  );
}

function watchAds(page: Page) {
  const hits: string[] = [];
  page.on('request', (r: Request) => {
    if (AD_HOSTS.test(r.url()) && !r.url().includes('gpt.js')) hits.push(r.url());
  });
  return hits;
}

const ALLOWED = [
  { path: '/', place: 'home' },
  { path: '/codex', place: 'codex' },
  { path: '/combat', place: 'leaderboard' },
  { path: '/catalogue', place: 'catalogue' },
  { path: '/sets', place: 'sets' },
  { path: '/albums', place: 'albums' },
] as const;
const FORBIDDEN = ['/octets', '/achats', '/cgv'];

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test(`écrans autorisés : pub servie sans saut de page (${vp.name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    await fakeAdStack(page);
    await login(page);
    for (const { path, place } of ALLOWED) {
      await page.goto(path);
      const slot = page.getByTestId(`ad-slot-${place}`);
      await expect(slot).toHaveAttribute('data-ad-state', 'served');
      // Seuls les sauts dus à l'arrivée de la pub comptent : la page a déjà fini de charger.
      await page.evaluate(() => ((window as unknown as { __cls: number }).__cls = 0));
      await expect(slot.locator('[data-fake-ad]')).toBeVisible();
      await page.waitForTimeout(300);
      const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
      expect(cls, `CLS ${path}`).toBeLessThan(0.1);
      await slot.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `captures/pub-${place}-${vp.name}.png` });
    }
  });
}

test('écrans interdits : aucun emplacement ni requête publicitaire, même après un accord', async ({
  page,
}) => {
  await fakeAdStack(page);
  const hits = watchAds(page);
  await login(page);
  // Écran d'ouverture : un vrai pack ouvert, repris sur /ouverture (sans pack, on revient à l'accueil).
  const { rows } = await pool.query<{ id: number }>(
    `select id from pack_types where code = 'standard'`,
  );
  const opened = await page.request.post('/api/packs/open', {
    data: { packTypeId: rows[0]!.id, idempotencyKey: randomUUID() },
  });
  expect(opened.ok(), await opened.text()).toBe(true);
  const reprise = `/ouverture?reprise=${(await opened.json()).openingId}`;
  for (const path of [...FORBIDDEN, reprise]) {
    await page.goto(path);
    await page.waitForTimeout(1500);
    expect(new URL(page.url()).pathname.replace(/^\/pixpedia/, ''), path).toBe(path.split('?')[0]);
    await expect(page.locator('[data-testid^="ad-slot-"]'), path).toHaveCount(0);
  }
  expect(hits).toEqual([]);
});

import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { chromium, type Browser } from 'playwright-core';

/**
 * Service de rendu des images du bot Discord (§25.3.4) : ouvre une page de rendu du front
 * (`/rendu/carte/:id`, `/rendu/profil/:id`), fait passer ses appels à l'API interne avec le
 * jeton du bot, attend `data-render-ready`, puis renvoie la capture PNG de la carte.
 * Appelé seulement par l'API (`POST /shot`, même jeton), sur le réseau Docker interne.
 *
 * Variables : `RENDERER_TOKEN` (= DISCORD_BOT_TOKEN_INTERNAL), `RENDER_WEB_URL` (front),
 * `RENDER_API_URL` (API, sans /api), `RENDERER_PORT` (3100).
 */
const TOKEN = process.env.RENDERER_TOKEN || process.env.DISCORD_BOT_TOKEN_INTERNAL || '';
const WEB_URL = (process.env.RENDER_WEB_URL ?? 'http://web/pixpedia').replace(/\/$/, '');
const API_URL = (process.env.RENDER_API_URL ?? 'http://api:3014').replace(/\/$/, '');
const PORT = Number(process.env.RENDERER_PORT ?? 3100);
const PATH_RE = /^\/rendu\/(carte|profil)\/\d{1,12}$/;
const MAX_PARALLEL = 2;

const sha = (s: string) => createHash('sha256').update(s).digest();
const expected = sha(TOKEN);
const authorized = (req: IncomingMessage) => {
  const h = req.headers.authorization ?? '';
  return !!TOKEN && h.startsWith('Bearer ') && timingSafeEqual(sha(h.slice(7)), expected);
};

let browser: Browser | null = null;
async function getBrowser() {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
  }
  return browser;
}

let running = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>) {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

/** Capture d'une page de rendu ; seules l'API interne, le front et les jaquettes IGDB passent. */
async function shot(path: string): Promise<Buffer> {
  const b = await getBrowser();
  const ctx = await b.newContext({
    viewport: { width: 800, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  try {
    await ctx.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const internal = url.pathname.match(/\/api(\/internal\/discord\/render-data\/.+)$/);
      if (internal) {
        const res = await fetch(`${API_URL}${internal[1]}`, {
          headers: { authorization: `Bearer ${TOKEN}` },
        });
        return route.fulfill({
          status: res.status,
          contentType: res.headers.get('content-type') ?? 'application/json',
          body: Buffer.from(await res.arrayBuffer()),
        });
      }
      // Les autres appels à l'API (session, réglages) ne servent pas au rendu.
      if (url.pathname.includes('/api/')) return route.fulfill({ status: 404, body: '{}' });
      if (req.method() !== 'GET') return route.abort();
      if (req.url().startsWith(WEB_URL) || url.hostname === 'images.igdb.com') {
        return route.continue();
      }
      if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
        return route.continue();
      }
      return route.abort();
    });
    const page = await ctx.newPage();
    await page.goto(`${WEB_URL}${path}`, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    const stage = page.locator('[data-render-ready]');
    await stage.waitFor({ timeout: 15_000 });
    return await stage.screenshot({ animations: 'disabled' });
  } finally {
    await ctx.close();
  }
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200).end('ok');
    return;
  }
  if (req.method !== 'POST' || req.url !== '/shot') {
    res.writeHead(404).end();
    return;
  }
  if (!authorized(req)) {
    res.writeHead(401).end();
    return;
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1000) break;
  }
  const path = (() => {
    try {
      return String((JSON.parse(body) as { path?: unknown }).path ?? '');
    } catch {
      return '';
    }
  })();
  if (!PATH_RE.test(path)) {
    res.writeHead(400).end();
    return;
  }
  try {
    const png = await slot(() => shot(path));
    res.writeHead(200, { 'content-type': 'image/png' }).end(png);
  } catch (err) {
    console.error(`[rendu] ${path} : ${(err as Error).message}`);
    res.writeHead(502).end();
  }
}

if (!TOKEN) {
  console.error('[rendu] RENDERER_TOKEN absent : le service refuse tout.');
}
createServer((req, res) => void handle(req, res)).listen(PORT, () => {
  console.log(`[rendu] prêt sur le port ${PORT} (front ${WEB_URL}, API ${API_URL})`);
});
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    void browser?.close().finally(() => process.exit(0));
  });
}

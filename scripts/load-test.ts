/**
 * Test de charge (lot 10) : N joueurs simultanés ouvrent chacun P packs (révélation carte par
 * carte), puis consultent leur classeur et leur profil. Temps de réponse par route (médiane,
 * p95, p99) et erreurs. Comptes créés supprimés à la fin.
 *
 *   LOAD_API=http://localhost:3014 npx tsx scripts/load-test.ts [--players 100] [--packs 10]
 *
 * Jamais contre la prod : refuse une adresse qui n'est pas locale.
 */
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createDb } from '../packages/db/src/index';

process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { values } = parseArgs({
  options: {
    players: { type: 'string', default: '100' },
    packs: { type: 'string', default: '10' },
  },
});
const API = process.env.LOAD_API ?? 'http://localhost:3014';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API)) {
  throw new Error(`Adresse refusée : ${API} (test de charge en local seulement).`);
}
const PLAYERS = Number(values.players);
const PACKS = Number(values.packs);
const TAG = randomUUID().slice(0, 6);

const times = new Map<string, number[]>();
const errors = new Map<string, number>();
async function call(
  route: string,
  path: string,
  init: RequestInit & { ip: string; cookie?: string },
) {
  const t0 = performance.now();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': init.ip,
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
  });
  const ms = performance.now() - t0;
  times.set(route, [...(times.get(route) ?? []), ms]);
  if (!res.ok)
    errors.set(`${route} ${res.status}`, (errors.get(`${route} ${res.status}`) ?? 0) + 1);
  return res;
}

const pct = (list: number[], p: number) => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
};

async function player(i: number, packTypeId: number) {
  const ip = `10.${200 + (i % 50)}.${Math.floor(i / 50)}.${(i % 250) + 1}`;
  const username = `charge_${TAG}_${i}`;
  const reg = await call('POST /auth/register', '/auth/register', {
    method: 'POST',
    ip,
    body: JSON.stringify({
      username,
      email: `${username}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    }),
  });
  if (!reg.ok) return;
  const cookie = /pixpedia_session=[^;]+/.exec(reg.headers.get('set-cookie') ?? '')?.[0];
  if (!cookie) return;
  for (let p = 0; p < PACKS; p++) {
    const open = await call('POST /packs/open', '/packs/open', {
      method: 'POST',
      ip,
      cookie,
      body: JSON.stringify({ packTypeId, idempotencyKey: randomUUID() }),
    });
    if (!open.ok) break;
    const { openingId, total: count } = (await open.json()) as { openingId: number; total: number };
    for (let index = 0; index < count; index++) {
      await call('POST /packs/openings/:id/reveal', `/packs/openings/${openingId}/reveal`, {
        method: 'POST',
        ip,
        cookie,
        body: JSON.stringify({ index }),
      });
    }
    await call('GET /collection', '/collection?page=1', { ip, cookie });
    await call('GET /me', '/me', { ip, cookie });
  }
}

const packs = (await (await fetch(`${API}/packs`)).json()) as {
  packs: { id: number; code: string }[];
};
const standard = packs.packs.find((p) => p.code === 'standard')!.id;
console.log(`${PLAYERS} joueurs × ${PACKS} packs contre ${API}…`);
const t0 = performance.now();
await Promise.all(Array.from({ length: PLAYERS }, (_, i) => player(i, standard)));
const total = (performance.now() - t0) / 1000;

const rows = [...times].map(([route, list]) => ({
  route,
  appels: list.length,
  médiane: Math.round(pct(list, 0.5)),
  p95: Math.round(pct(list, 0.95)),
  p99: Math.round(pct(list, 0.99)),
  max: Math.round(Math.max(...list)),
}));
console.table(rows);
const calls = rows.reduce((n, r) => n + r.appels, 0);
console.log(
  `${calls} appels en ${total.toFixed(1)} s (${(calls / total).toFixed(0)} par seconde).`,
);
console.log('Erreurs :', errors.size ? Object.fromEntries(errors) : 'aucune');

// Ménage : les comptes du test disparaissent (cartes et ouvertures en cascade).
const { pool } = createDb(process.env.DATABASE_URL);
const { rowCount } = await pool.query(`delete from users where username like $1`, [
  `charge\\_${TAG}\\_%`,
]);
console.log(`${rowCount} comptes de test supprimés.`);
await pool.end();

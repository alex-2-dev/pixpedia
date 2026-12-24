/** F28b : métriques internes. Données inventées, base simulée. */
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@pixpedia/db';
import { buildApp } from './app';
import { buildMetricsServer, createRequestStats } from './internal-metrics';

const TOKEN = 'jeton-metriques-invente-'.padEnd(40, 'm');
const rows = [{ today: 3, d7: 12 }, { today: 40, h1: 7 }, { today: 5, active: 2 }, { code: 'S1', name: 'Console Wars', status: 'active', starts_at: new Date('2027-01-01T00:00:00Z'), ends_at: null }];
const fakeDb = () => {
  let i = 0;
  return { execute: vi.fn(async () => ({ rows: [rows[i++ % 4]] })) } as unknown as Db;
};

describe('compteurs en mémoire', () => {
  it('5xx, p95 par fenêtre, joueurs vus en 5 min', () => {
    let t = Date.parse('2027-01-15T10:00:00Z');
    const s = createRequestStats(() => t);
    for (let i = 1; i <= 100; i++) s.record(i <= 3 ? 500 : 200, i * 10, i % 10);
    expect(s.window(5)).toEqual({ total: 100, s5xx: 3, p95Ms: 950 });
    expect(s.online()).toBe(9);
    t += 6 * 60_000;
    expect(s.online()).toBe(0);
    expect(s.window(5).total).toBe(0);
    expect(s.window(10).total).toBe(100);
  });
});

describe('GET /internal/metrics', () => {
  const stats = createRequestStats();
  const app = buildMetricsServer({ db: fakeDb(), stats, token: TOKEN });
  it('jeton exigé, en-têtes de proxy refusés, seulement des nombres', async () => {
    expect((await app.inject('/internal/metrics')).statusCode).toBe(401);
    expect((await app.inject({ url: '/internal/metrics', headers: { authorization: 'Bearer mauvais' } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/internal/metrics', headers: { authorization: `Bearer ${TOKEN}`, 'x-forwarded-for': '1.2.3.4' } })).statusCode).toBe(403);
    const r = await app.inject({ url: '/internal/metrics', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ signups: { today: 3, d7: 12 }, packs: { today: 40, h1: 7 }, duels: { today: 5, active: 2 }, season: { code: 'S1', status: 'active', endsAt: null } });
    expect((await app.inject({ method: 'GET', url: '/autre', headers: { authorization: `Bearer ${TOKEN}` } })).statusCode).toBe(404);
  });
  it('jeton trop court : refus de démarrer', () => {
    expect(() => buildMetricsServer({ db: fakeDb(), stats, token: 'court' })).toThrow(/32/);
  });
  it('l’API alimente les compteurs', async () => {
    const s = createRequestStats();
    const api = await buildApp({ db: { execute: vi.fn(async () => ({ rows: [] })) } as unknown as Db, requestStats: s });
    await api.inject('/health');
    expect(s.window(1).total).toBe(1);
  });
});

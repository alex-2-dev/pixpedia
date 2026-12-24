/**
 * Pixpedia en direct pour le tableau de bord Alex² (F28b, branche feat/internal-metrics, non déployée).
 *
 * - `createRequestStats` : compteurs EN MÉMOIRE alimentés par un hook de l'API (statut, durée, joueur
 *   connecté) : 5xx et p95 par minute sur 15 min, joueurs vus dans les 5 dernières minutes. Aucun
 *   identifiant n'en sort : seulement des nombres.
 * - `buildMetricsServer` : serveur Fastify À PART (jamais derrière NGINX), une seule route
 *   GET /internal/metrics, jeton Bearer (INTERNAL_METRICS_TOKEN, 32 caractères au moins) comparé à
 *   temps constant ; toute requête portant un en-tête de proxy est refusée.
 */
import { timingSafeEqual, createHash } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';

const MINUTES = 15;
const MAX_SAMPLES = 2000;

interface Bucket {
  minute: number;
  total: number;
  s5xx: number;
  durations: number[];
}

export function createRequestStats(now: () => number = Date.now) {
  const buckets: Bucket[] = [];
  const online = new Map<number, number>();
  const minuteOf = (t: number) => Math.floor(t / 60_000);
  return {
    record(status: number, ms: number, userId?: number | null) {
      const t = now();
      const m = minuteOf(t);
      let b = buckets.at(-1);
      if (!b || b.minute !== m) {
        b = { minute: m, total: 0, s5xx: 0, durations: [] };
        buckets.push(b);
        while (buckets.length && buckets[0]!.minute <= m - MINUTES) buckets.shift();
      }
      b.total += 1;
      if (status >= 500) b.s5xx += 1;
      if (b.durations.length < MAX_SAMPLES) b.durations.push(ms);
      if (userId) {
        online.set(userId, t);
        if (online.size > 50_000) for (const [k, v] of online) if (t - v > 5 * 60_000) online.delete(k);
      }
    },
    /** Résumé sur les `minutes` dernières minutes (minute en cours comprise). */
    window(minutes: number) {
      const m = minuteOf(now());
      const bs = buckets.filter((b) => b.minute > m - minutes);
      const total = bs.reduce((a, b) => a + b.total, 0);
      const s5xx = bs.reduce((a, b) => a + b.s5xx, 0);
      const d = bs.flatMap((b) => b.durations).sort((a, b) => a - b);
      const p95 = d.length ? d[Math.min(d.length - 1, Math.ceil(d.length * 0.95) - 1)]! : null;
      return { total, s5xx, p95Ms: p95 === null ? null : Math.round(p95) };
    },
    online(): number {
      const t = now();
      let n = 0;
      for (const v of online.values()) if (t - v <= 5 * 60_000) n += 1;
      return n;
    },
  };
}
export type RequestStats = ReturnType<typeof createRequestStats>;

export interface InternalMetrics {
  at: string;
  online5m: number;
  signups: { today: number; d7: number };
  packs: { today: number; h1: number };
  duels: { today: number; active: number };
  http: { last5: { total: number; s5xx: number; p95Ms: number | null }; last10: { total: number; s5xx: number; p95Ms: number | null } };
  season: { code: string; name: string; status: string; startsAt: string; endsAt: string | null } | null;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : null);

export async function collectMetrics(db: Db, stats: RequestStats, now: () => number = Date.now): Promise<InternalMetrics> {
  // « Aujourd'hui » = jour de Paris.
  const day = sql`(date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris')`;
  const [u, p, d, s] = await Promise.all([
    db.execute(sql`select count(*) filter (where created_at >= ${day}) as today, count(*) filter (where created_at >= now() - interval '7 days') as d7 from users where created_at >= now() - interval '7 days'`),
    db.execute(sql`select count(*) filter (where opened_at >= ${day}) as today, count(*) filter (where opened_at >= now() - interval '1 hour') as h1 from pack_openings where opened_at >= least(${day}, now() - interval '1 hour')`),
    db.execute(sql`select (select count(*) from duels where created_at >= ${day}) as today, (select count(*) from duels where status = 'active') as active`),
    db.execute(sql`select code, name, status, starts_at, ends_at from seasons where status in ('active', 'transition') order by starts_at desc limit 1`),
  ]);
  const row = (r: unknown) => ((r as { rows?: Record<string, unknown>[] }).rows ?? [])[0] ?? {};
  const season = row(s);
  return {
    at: new Date(now()).toISOString(),
    online5m: stats.online(),
    signups: { today: num(row(u).today), d7: num(row(u).d7) },
    packs: { today: num(row(p).today), h1: num(row(p).h1) },
    duels: { today: num(row(d).today), active: num(row(d).active) },
    http: { last5: stats.window(5), last10: stats.window(10) },
    season: season.code ? { code: String(season.code), name: String(season.name), status: String(season.status), startsAt: iso(season.starts_at)!, endsAt: iso(season.ends_at) } : null,
  };
}

const PROXY_HEADERS = ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'forwarded'];

export function buildMetricsServer(o: { db: Db; stats: RequestStats; token: string; now?: () => number }): FastifyInstance {
  if (o.token.length < 32) throw new Error('INTERNAL_METRICS_TOKEN : 32 caractères au moins');
  const want = createHash('sha256').update(o.token).digest();
  const app = Fastify({ logger: false, bodyLimit: 1024, trustProxy: false });
  app.get('/internal/metrics', async (req, reply) => {
    if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return reply.code(403).send({ error: 'forbidden' });
    const auth = req.headers.authorization;
    const got = createHash('sha256').update(typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '').digest();
    if (!timingSafeEqual(got, want)) return reply.code(401).send({ error: 'unauthorized' });
    reply.header('cache-control', 'no-store');
    return collectMetrics(o.db, o.stats, o.now);
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));
  return app;
}

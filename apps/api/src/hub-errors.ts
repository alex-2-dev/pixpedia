/**
 * Erreurs de Pixpedia vers le tableau de bord Alex² (F27, branche feat/internal-metrics, non déployée).
 *
 * - Serveur : erreurs 500 du gestionnaire Fastify et promesses rejetées non traitées.
 * - Navigateur : POST /client-errors (même origine), 10 par client et par 15 min, 8 Ko, champs bornés.
 * Envoi signé (HMAC-SHA256 horodaté, secret HUB_ERRORS_SECRET) sur le réseau interne
 * alex2-hub-pixpedia-link, en arrière-plan, 3 s au plus, 30 par minute au plus.
 * Jamais d'IP, de pseudo, de courriel, de cookie ni de corps de requête : message, pile, chemin.
 */
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

export interface HubReport {
  source: 'serveur' | 'navigateur';
  message: string;
  stack?: string | null;
  page?: string | null;
  userAgent?: string | null;
}

export interface HubErrorsOptions {
  secret?: string | undefined;
  url?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);

/** Chemin seul : les paramètres peuvent contenir un jeton (OAuth, lien magique) ou un courriel. */
export function pathOnly(p: unknown): string | null {
  if (typeof p !== 'string' || !p) return null;
  return (p.split(/[?#]/)[0] ?? '').slice(0, 200) || '/';
}

export function createHubReporter(o: HubErrorsOptions = {}) {
  const secret = o.secret ?? process.env.HUB_ERRORS_SECRET;
  const url = o.url ?? process.env.HUB_ERRORS_URL ?? 'http://10.210.48.18:7422/errors';
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  let sent: number[] = [];
  return function report(r: HubReport): boolean {
    if (!secret || secret.length < 32) return false;
    const t0 = now();
    sent = sent.filter((t) => t0 - t < 60_000);
    if (sent.length >= 30) return false;
    sent.push(t0);
    const body = JSON.stringify({
      source: r.source,
      message: str(r.message, 1000) ?? 'Erreur sans message',
      stack: str(r.stack, 8000),
      page: pathOnly(r.page),
      userAgent: str(r.userAgent, 300),
    });
    const t = Math.floor(t0 / 1000);
    const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
    void doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-alex2-signature': `t=${t},v1=${sig}` },
      body,
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
    return true;
  };
}

export type HubReporter = ReturnType<typeof createHubReporter>;

/** POST /client-errors : erreurs du navigateur (seulement message, pile, chemin). */
export async function clientErrorRoutes(app: FastifyInstance, opts: { report: HubReporter }) {
  app.post(
    '/client-errors',
    { bodyLimit: 8 * 1024, config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const message = str(b.message, 1000);
      if (!message) return reply.code(400).send({ error: 'bad_request' });
      opts.report({ source: 'navigateur', message, stack: str(b.stack, 8000), page: pathOnly(b.page), userAgent: str(req.headers['user-agent'], 300) });
      return reply.code(204).send();
    },
  );
}

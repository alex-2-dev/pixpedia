/**
 * Erreurs de Pixpedia vers le tableau de bord Alex² (F27, branche feat/internal-metrics, non déployée).
 *
 * - Serveur : erreurs 500 du gestionnaire Fastify et promesses rejetées non traitées.
 * - Navigateur : POST /client-errors (même origine), 10 par client et par 15 min, 8 Ko, champs bornés.
 * Envoi signé (HMAC-SHA256 horodaté, secret HUB_ERRORS_SECRET) sur le réseau interne
 * alex2-hub-pixpedia-link, en arrière-plan, 3 s au plus, 30 par minute au plus.
 * Jamais d'IP, de pseudo, de courriel, de cookie ni de corps de requête : message, pile, chemin.
 * Erreurs SQL réduites à un libellé + code (jamais la requête ni ses paramètres) : sanitizeError().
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

/**
 * Page du navigateur : seul le PREMIER segment est gardé (`/joueur/jean` → `/joueur/:…`), car les
 * suivants peuvent être un pseudo, un identifiant ou un code. Appliqué côté serveur : la valeur du
 * client n'est pas crue.
 */
export function maskClientPath(p: unknown): string | null {
  const path = pathOnly(p);
  if (!path) return null;
  const segs = path.split('/').filter(Boolean);
  const first = segs[0] && /^[a-z0-9-]{1,40}$/i.test(segs[0]) ? segs[0] : ':…';
  return segs.length === 0 ? '/' : `/${first}${segs.length > 1 ? '/:…' : ''}`;
}

/**
 * Nettoyage central, pour tout appelant :
 * - erreur de requête SQL (Drizzle « Failed query: … params: … », erreur pg avec `detail`) → libellé
 *   fixe + code du pilote, jamais la requête, ses paramètres ni le détail ;
 * - pile reconstruite à partir des seules lignes « at … » (l'en-tête répète le message) ;
 * - courriels, IP et longs jetons masqués partout.
 */
const mask = (t: string) =>
  t
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<courriel>')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<jeton>');

export function sanitizeError(err: unknown): { message: string; stack: string | null } {
  if (!(err instanceof Error)) return { message: 'Rejet sans objet Error', stack: null };
  const cause = (err as { cause?: { code?: unknown } }).cause;
  const code = (err as { code?: unknown }).code ?? cause?.code;
  const sqlish = /^Failed query:/i.test(err.message) || err.name === 'DrizzleQueryError' || (err as { detail?: unknown }).detail !== undefined || (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code));
  const frames = (err.stack ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .slice(0, 30)
    .join('\n');
  const message = sqlish ? `Erreur de base de données${typeof code === 'string' ? ` (code ${code.slice(0, 10)})` : ''}` : mask(err.message).slice(0, 1000);
  return { message, stack: frames ? mask(frames) : null };
}

export function createHubReporter(o: HubErrorsOptions = {}) {
  const secret = o.secret ?? process.env.HUB_ERRORS_SECRET;
  const url = o.url ?? process.env.HUB_ERRORS_URL ?? 'http://10.210.48.18:7422/errors';
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  // Budgets séparés : le navigateur (public) n'entame jamais celui du serveur.
  const budget = { serveur: 30, navigateur: 15 } as const;
  const sent: Record<HubReport['source'], number[]> = { serveur: [], navigateur: [] };
  let lastDropLog = 0;
  return function report(r: HubReport): boolean {
    if (!secret || secret.length < 32) return false;
    const t0 = now();
    const list = (sent[r.source] = sent[r.source].filter((t) => t0 - t < 60_000));
    if (list.length >= budget[r.source]) {
      if (t0 - lastDropLog > 60_000) {
        lastDropLog = t0;
        console.warn(`Tableau de bord : envois d'erreurs (${r.source}) suspendus pour la minute (plus de ${budget[r.source]})`);
      }
      return false;
    }
    list.push(t0);
    const body = JSON.stringify({
      source: r.source,
      message: mask(str(r.message, 1000) ?? 'Erreur sans message'),
      stack: r.stack ? mask(str(r.stack, 8000) ?? '') : null,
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
      opts.report({ source: 'navigateur', message, stack: str(b.stack, 8000), page: maskClientPath(b.page), userAgent: str(req.headers['user-agent'], 300) });
      return reply.code(204).send();
    },
  );
}

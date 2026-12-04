import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { ADMIN_COOKIE } from './admin';
import { SESSION_COOKIE } from './sessions';

/**
 * Protection CSRF (04/12). Deux barrières sur toute requête qui modifie (POST, PUT, PATCH,
 * DELETE) :
 *
 * 1. **Origine** : l'en-tête `Origin` (toujours envoyé par les navigateurs sur ces méthodes) doit
 *    être celui du site (même hôte que la requête, `PUBLIC_URL` ou `CORS_ORIGIN`). Sans `Origin`,
 *    `Sec-Fetch-Site` ne doit pas dire `same-site` ni `cross-site` : les autres sous-domaines
 *    d'alex2-server.fr sont « du même site » pour `SameSite=lax`, pas pour ce contrôle.
 * 2. **Jeton** : dès qu'un cookie de session est présent, l'en-tête `x-csrf-token` doit valoir
 *    `csrfToken(session)`. Le jeton est dérivé de la session (HMAC, aucune table), renvoyé dans
 *    l'en-tête de réponse `x-csrf-token` de chaque appel ; le front le garde en mémoire.
 *    Dashboard : même chose avec le cookie admin, pour les routes `/admin`.
 *
 * Les clients sans cookie (bot Discord et son jeton, webhook Stripe signé) ne sont pas concernés.
 * Limite connue : une page servie sur la **même origine** (autre appli sous alex2-server.fr)
 * peut lire le jeton ; seule une origine dédiée à Pixpedia l'empêcherait.
 */
export const CSRF_HEADER = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const csrfToken = (sessionToken: string) =>
  createHmac('sha256', sessionToken).update('pixpedia:csrf:v1').digest('base64url');

const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const isAdminPath = (path: string) => path === '/admin' || path.startsWith('/admin/');

/** Cookie de session qui compte pour cette requête : celui du dashboard sur `/admin`. */
function sessionOf(req: FastifyRequest): string | undefined {
  const path = req.url.split('?')[0]!;
  return req.cookies[isAdminPath(path) ? ADMIN_COOKIE : SESSION_COOKIE] || undefined;
}

/** Origine acceptée : même hôte que la requête, ou une origine déclarée. */
export function originAllowed(
  origin: string,
  host: string | undefined,
  allowed: ReadonlySet<string>,
): boolean {
  if (allowed.has(origin)) return true;
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    // `Origin: null` (iframe isolée, redirection) ou valeur illisible.
    return false;
  }
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

export const csrfPlugin = fp<{ enabled: boolean; origins: readonly string[] }>(
  async (app, { enabled, origins }) => {
    const allowed = new Set(origins.map(originOf).filter((o): o is string => !!o));

    app.addHook('onRequest', async (req, reply) => {
      const session = sessionOf(req);
      const expected = session ? csrfToken(session) : null;
      // Le front lit son jeton sur n'importe quelle réponse (y compris un refus 403).
      if (expected) reply.header(CSRF_HEADER, expected);
      if (!enabled || SAFE_METHODS.has(req.method)) return;

      const origin = req.headers.origin;
      const site = req.headers['sec-fetch-site'];
      const badOrigin =
        origin !== undefined
          ? !originAllowed(origin, req.headers.host, allowed)
          : site === 'cross-site' || site === 'same-site';
      if (badOrigin) return reply.code(403).send({ error: 'csrf_origin' });

      if (expected) {
        const sent = req.headers[CSRF_HEADER];
        if (typeof sent !== 'string' || !sameToken(sent, expected)) {
          return reply.code(403).send({ error: 'csrf_token' });
        }
      }
    });
  },
);

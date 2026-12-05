import { createHmac } from 'node:crypto';
import { test as base, type APIRequestContext } from '@playwright/test';

export * from '@playwright/test';

/**
 * Anti-CSRF (04/12) dans les tests e2e : l'API exige l'en-tête `x-csrf-token` (HMAC de la
 * session, même calcul que `apps/api/src/auth/csrf.ts`) sur toute requête qui modifie dès qu'un
 * cookie de session est là. Le front l'envoie via `api()` ; les appels directs des tests
 * (`page.request.post`…) passent par ici, pour tous les contextes (pages créées à la main
 * comprises) : le jeton est calculé au moment de l'appel, depuis le cookie du contexte
 * (`pixpedia_admin` pour `/api/admin`).
 */
const csrfFor = (session: string) =>
  createHmac('sha256', session).update('pixpedia:csrf:v1').digest('base64url');

const METHODS = ['fetch', 'post', 'put', 'patch', 'delete'] as const;
let patched = false;

function patch(proto: APIRequestContext) {
  for (const name of METHODS) {
    const original = proto[name] as (...args: unknown[]) => Promise<unknown>;
    (proto as unknown as Record<string, unknown>)[name] = async function (
      this: APIRequestContext,
      url: unknown,
      options: { method?: string; headers?: Record<string, string> } = {},
    ) {
      const method = (name === 'fetch' ? (options.method ?? 'GET') : name).toUpperCase();
      const headers = options.headers ?? {};
      const has = Object.keys(headers).some((h) => h.toLowerCase() === 'x-csrf-token');
      if (method !== 'GET' && method !== 'HEAD' && !has && typeof url === 'string') {
        const cookie = /\/api\/admin(\/|\?|$)/.test(url) ? 'pixpedia_admin' : 'pixpedia_session';
        const { cookies } = await this.storageState();
        const session = cookies.find((c) => c.name === cookie)?.value;
        if (session)
          options = { ...options, headers: { ...headers, 'x-csrf-token': csrfFor(session) } };
      }
      return original.call(this, url, options);
    };
  }
}

export const test = base.extend<{ csrf: void }>({
  csrf: [
    async ({ playwright }, use) => {
      if (!patched) {
        const probe = await playwright.request.newContext();
        patch(Object.getPrototypeOf(probe) as APIRequestContext);
        await probe.dispose();
        patched = true;
      }
      await use();
    },
    { auto: true },
  ],
});

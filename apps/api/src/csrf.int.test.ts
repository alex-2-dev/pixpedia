import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { csrfToken } from './auth/csrf';

const url = process.env.TEST_DATABASE_URL;

/**
 * Protection CSRF (04/12, `auth/csrf.ts`) activée comme en production : origine contrôlée sur
 * toute requête qui modifie, jeton dérivé de la session exigé dès qu'un cookie est présent,
 * text/plain refusé (formulaire HTML forgé).
 */
describe.skipIf(!url)('CSRF (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const host = 'alex2-server.fr';

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings: createSettings(db, 0),
      csrf: true,
      corsOrigins: ['http://localhost:5186'],
      publicUrl: 'https://alex2-server.fr/pixpedia',
    });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate users restart identity cascade`);
  });

  async function session() {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      headers: { host, origin: `https://${host}`, 'sec-fetch-site': 'same-origin' },
      payload: {
        username: 'Alice',
        email: 'alice@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { cookie: `${c.name}=${c.value}`, token: csrfToken(c.value) };
  }

  it('sans jeton, une requête qui modifie est refusée ; le jeton arrive avec chaque réponse', async () => {
    const s = await session();
    const me = await app.inject({ url: '/me', headers: { host, cookie: s.cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.headers['x-csrf-token']).toBe(s.token);

    const base = { host, origin: `https://${host}`, cookie: s.cookie };
    let res = await app.inject({ method: 'POST', url: '/auth/logout', headers: base });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('csrf_token');
    // Le refus porte le bon jeton : le front rejoue une fois.
    expect(res.headers['x-csrf-token']).toBe(s.token);
    res = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { ...base, 'x-csrf-token': 'faux' },
    });
    expect(res.json().error).toBe('csrf_token');
    res = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { ...base, 'x-csrf-token': s.token },
    });
    expect(res.statusCode).toBeLessThan(300);
  });

  it('origine : autre site ou autre sous-domaine refusés, même jeton à l’appui', async () => {
    const s = await session();
    const post = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: { host, cookie: s.cookie, 'x-csrf-token': s.token, ...headers },
      });
    for (const origin of ['https://evil.example', 'https://dev.alex2-server.fr', 'null']) {
      const res = await post({ origin });
      expect(res.statusCode, origin).toBe(403);
      expect(res.json().error).toBe('csrf_origin');
    }
    // Sans Origin, le navigateur dit d'où vient la requête.
    expect((await post({ 'sec-fetch-site': 'same-site' })).json().error).toBe('csrf_origin');
    expect((await post({ 'sec-fetch-site': 'cross-site' })).json().error).toBe('csrf_origin');
    // Origine du proxy de dev (CORS_ORIGIN) acceptée.
    expect((await post({ origin: 'http://localhost:5186' })).statusCode).toBeLessThan(300);
  });

  it('formulaire forgé en text/plain : refusé avant toute route', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { host, origin: `https://${host}`, 'content-type': 'text/plain' },
      payload: '{"email":"alice@test.fr","password":"x"}',
    });
    expect(res.statusCode).toBe(415);
  });

  it('dashboard : le jeton suit le cookie admin, pas celui du jeu', async () => {
    const s = await session();
    const admin = 'pixpedia_admin=session-admin';
    const headers = { host, origin: `https://${host}`, cookie: `${s.cookie}; ${admin}` };
    let res = await app.inject({
      method: 'POST',
      url: '/admin/auth/logout',
      headers: { ...headers, 'x-csrf-token': s.token },
    });
    expect(res.json().error).toBe('csrf_token');
    expect(res.headers['x-csrf-token']).toBe(csrfToken('session-admin'));
    res = await app.inject({
      method: 'POST',
      url: '/admin/auth/logout',
      headers: { ...headers, 'x-csrf-token': csrfToken('session-admin') },
    });
    expect(res.statusCode).toBeLessThan(300);
  });

  it('client sans cookie (bot, webhook) : seule l’origine compte', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { host },
      payload: { email: 'personne@test.fr', password: 'mot-de-passe-solide' },
    });
    expect(res.statusCode).toBe(401);
  });
});

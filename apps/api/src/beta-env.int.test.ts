import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db } from '@pixpedia/db';
import { buildApp } from './app';

const url = process.env.TEST_DATABASE_URL;

/**
 * Bêta séparée (13/12, docs/plan-beta-separee.md) : avec `PIXPEDIA_ENV=beta`, pas d'inscription,
 * connexion réservée aux testeurs et aux admins, session coupée dès qu'un compte n'est plus testeur.
 * Sans la variable (le jeu), rien ne change.
 */
describe.skipIf(!url)('Bêta séparée : accès des testeurs (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;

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
    });
  });
  afterAll(async () => {
    await app?.close();
    await end?.();
  });
  beforeEach(async () => {
    delete process.env.PIXPEDIA_ENV;
    await db.execute(sql`truncate users restart identity cascade`);
  });
  afterEach(() => {
    delete process.env.PIXPEDIA_ENV;
  });

  const register = (username: string) =>
    app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        email: `${username.toLowerCase()}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
  const login = (username: string) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: `${username.toLowerCase()}@test.fr`, password: 'mot-de-passe-solide' },
    });
  const me = (cookie: string) => app.inject({ method: 'GET', url: '/me', headers: { cookie } });
  const cookieOf = (res: Awaited<ReturnType<typeof login>>) => {
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return `${c.name}=${c.value}`;
  };

  it('le jeu : inscription et connexion pour tous', async () => {
    expect((await register('Joueur')).statusCode).toBe(201);
    expect((await login('Joueur')).statusCode).toBe(200);
  });

  it('la bêta : pas d’inscription, testeurs et admins seulement', async () => {
    await register('Joueur');
    await register('Testeuse');
    await register('Patron');
    await db.execute(sql`update users set beta_tester = true where username = 'Testeuse'`);
    await db.execute(sql`update users set role = 'admin' where username = 'Patron'`);

    process.env.PIXPEDIA_ENV = 'beta';
    const closed = await register('Nouveau');
    expect(closed.statusCode).toBe(403);
    expect(closed.json()).toEqual({ error: 'beta_testers_only' });

    const refused = await login('Joueur');
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: 'beta_testers_only' });
    expect((await login('Patron')).statusCode).toBe(200);

    const ok = await login('Testeuse');
    expect(ok.statusCode).toBe(200);
    const cookie = cookieOf(ok);
    expect((await me(cookie)).statusCode).toBe(200);

    // Retirée des testeurs : la session ne vaut plus rien sur la bêta, tout de suite.
    await db.execute(sql`update users set beta_tester = false where username = 'Testeuse'`);
    expect((await me(cookie)).statusCode).toBe(401);

    // Sur le jeu, la même session reste valable.
    delete process.env.PIXPEDIA_ENV;
    expect((await me(cookie)).statusCode).toBe(200);
  });
});

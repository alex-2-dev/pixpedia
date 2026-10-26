import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Mail } from '@pixpedia/db';
import { buildApp } from './app';

const url = process.env.TEST_DATABASE_URL;

/**
 * Mot de passe oublié (26/10) : même réponse pour un email inconnu, lien d'une heure à usage
 * unique, nouvelles sessions seulement, anciennes fermées, ancien mot de passe refusé.
 */
describe.skipIf(!url)('Mot de passe oublié (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const sent: Mail[] = [];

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
      publicUrl: 'https://jeu.test/pixpedia',
      mailer: { configured: true, send: async (m) => (sent.push(m), true) },
    });
  });
  afterAll(async () => {
    await app?.close();
    await end?.();
  });
  beforeEach(async () => {
    sent.length = 0;
    await db.execute(sql`truncate users restart identity cascade`);
  });

  it('lien par email, nouveau mot de passe, sessions fermées, lien à usage unique', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Oublieux',
        email: 'oubli@test.fr',
        password: 'ancien-mot-de-passe',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const c = reg.cookies.find((x) => x.name === 'pixpedia_session')!;
    const cookie = `${c.name}=${c.value}`;
    sent.length = 0;

    // Email inconnu : même réponse, rien n'est envoyé.
    const unknown = await app.inject({
      method: 'POST',
      url: '/auth/password-reset',
      payload: { email: 'personne@test.fr' },
    });
    expect(unknown.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(0);

    await app.inject({
      method: 'POST',
      url: '/auth/password-reset',
      payload: { email: 'OUBLI@test.fr' },
    });
    expect(sent).toHaveLength(1);
    const token = /nouveau\?jeton=([\w-]+)/.exec(sent[0]!.text)![1]!;

    const confirm = (password: string) =>
      app.inject({
        method: 'POST',
        url: '/auth/password-reset/confirm',
        payload: { token, password },
      });
    expect((await confirm('court')).statusCode).toBe(400);
    expect((await confirm('nouveau-mot-de-passe')).json()).toEqual({ reset: true });
    // Usage unique ; ancienne session fermée ; ancien mot de passe refusé, nouveau accepté.
    expect((await confirm('encore-un-autre-mdp')).json()).toEqual({ error: 'invalid_token' });
    expect((await app.inject({ url: '/me', headers: { cookie } })).statusCode).toBe(401);
    const login = (password: string) =>
      app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'oubli@test.fr', password },
      });
    expect((await login('ancien-mot-de-passe')).statusCode).toBe(401);
    expect((await login('nouveau-mot-de-passe')).statusCode).toBe(200);
    const { rows } = await db.execute<{ verified: boolean }>(
      sql`select email_verified_at is not null as verified from users`,
    );
    expect(rows).toEqual([{ verified: true }]);
  });

  it('lien expiré refusé ; 3 liens par heure au plus', async () => {
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Presse',
        email: 'presse@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    sent.length = 0;
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST',
        url: '/auth/password-reset',
        payload: { email: 'presse@test.fr' },
      });
    }
    expect(sent).toHaveLength(3);
    await db.execute(sql`update password_resets set expires_at = now() - interval '1 minute'`);
    const token = /nouveau\?jeton=([\w-]+)/.exec(sent[0]!.text)![1]!;
    const r = await app.inject({
      method: 'POST',
      url: '/auth/password-reset/confirm',
      payload: { token, password: 'nouveau-mot-de-passe' },
    });
    expect(r.json()).toEqual({ error: 'invalid_token' });
  });
});

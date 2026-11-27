import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { fromParis } from '@pixpedia/shared';
import { buildApp } from './app';
import { adsEnvFrom } from './routes/ads';

const url = process.env.TEST_DATABASE_URL;

/** Publicités (chantier C1) : configuration, mineurs, production sans identifiants. */
describe.skipIf(!url)('Publicités (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let now = fromParis(2026, 11, 27, 12);
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
  const make = async (env: Record<string, string>) => {
    const app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
      stripe: null,
      ads: adsEnvFrom(env),
    });
    apps.push(app);
    return app;
  };

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
  });
  afterAll(async () => {
    for (const a of apps) await a.close();
    await end?.();
  });
  beforeEach(async () => {
    await db.execute(sql`truncate users, feature_flags, discord_accounts restart identity cascade`);
    await db.execute(sql`insert into feature_flags (key, enabled) values ('FEATURE_ADS', true)`);
    now = fromParis(2026, 11, 27, 12);
  });

  async function register(app: Awaited<ReturnType<typeof buildApp>>, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: name,
        email: `${name}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { cookie: `${c.name}=${c.value}`, id: res.json().user.id as number };
  }

  it('dev sans identifiants : blocs de test ; âge inconnu = mineur ; jamais la date', async () => {
    const app = await make({});
    const anon = (await app.inject({ url: '/ads/config' })).json();
    expect(anon).toMatchObject({
      enabled: true,
      testUnits: true,
      minor: true,
      rewarded: false,
      cmp: null,
    });
    expect(anon.units.home).toBe('/6355419/Travel/Europe');
    const p = await register(app, 'Adulte');
    await db.execute(sql`update users set birth_month = '1990-05-01' where id = ${p.id}`);
    const me = (await app.inject({ url: '/ads/config', headers: { cookie: p.cookie } })).json();
    expect(me.minor).toBe(false);
    expect(JSON.stringify(me)).not.toContain('1990');
  });

  it('production sans code réseau : rien ne se charge ; avec : blocs du réseau, CMP Google', async () => {
    const off = await make({ NODE_ENV: 'production' });
    expect((await off.inject({ url: '/ads/config' })).json().enabled).toBe(false);
    const on = await make({
      NODE_ENV: 'production',
      ADS_GPT_NETWORK: '12345678',
      ADS_PUBLISHER_ID: 'pub-1234567890123456',
      ADS_CMP: 'google',
    });
    const cfg = (await on.inject({ url: '/ads/config' })).json();
    expect(cfg).toMatchObject({
      enabled: true,
      testUnits: false,
      cmp: 'google',
      publisherId: 'pub-1234567890123456',
    });
    expect(cfg.units.codex).toBe('/12345678/pixpedia_collection');
    expect(cfg.units.profile).toBe('/12345678/pixpedia_community');
    expect(cfg.units.rewarded).toBe('/12345678/pixpedia_rewarded');
  });

  it('production sans code réseau, lot fermé : aperçu des admins seulement (pubs limitées)', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_ADS'`);
    const prod = await make({ NODE_ENV: 'production' });
    const player = await register(prod, 'Joueur');
    const admin = await register(prod, 'Patron');
    await db.execute(sql`update users set role = 'admin' where id = ${admin.id}`);
    const cfg = (cookie?: string) =>
      prod.inject({ url: '/ads/config', headers: cookie ? { cookie } : {} }).then((r) => r.json());
    expect((await cfg()).enabled).toBe(false);
    expect(await cfg(player.cookie)).toMatchObject({ enabled: false, preview: false });
    expect(await cfg(admin.cookie)).toMatchObject({
      enabled: true,
      preview: true,
      testUnits: true,
      cmp: null,
    });
    // Lot ouvert à tous : toujours rien pour les joueurs sans code réseau.
    await db.execute(sql`update feature_flags set enabled = true where key = 'FEATURE_ADS'`);
    expect((await cfg(player.cookie)).enabled).toBe(false);
  });

  it('ads.txt seulement avec un numéro d’éditeur ; mois de naissance déclaré une fois', async () => {
    const none = await make({});
    expect((await none.inject({ url: '/ads.txt' })).statusCode).toBe(404);
    const app = await make({ ADS_PUBLISHER_ID: 'pub-1234567890123456' });
    const txt = await app.inject({ url: '/ads.txt' });
    expect(txt.body).toBe('google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
    const p = await register(app, 'Majeur');
    const call = (method: 'GET' | 'POST', payload?: object) =>
      app.inject({
        method,
        url: '/me/birth-month',
        headers: { cookie: p.cookie },
        ...(payload ? { payload } : {}),
      });
    expect((await call('GET')).json()).toEqual({ set: false });
    expect((await call('POST', { birthMonth: '1990-05' })).json()).toEqual({ minor: false });
    expect((await call('POST', { birthMonth: '1970-01' })).json().error).toBe(
      'birth_month_already_set',
    );
    expect(
      (await app.inject({ url: '/ads/config', headers: { cookie: p.cookie } })).json().minor,
    ).toBe(false);
  });

  it('lot coupé : désactivé', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_ADS'`);
    const app = await make({});
    expect((await app.inject({ url: '/ads/config' })).json().enabled).toBe(false);
  });

  describe('pub récompensée (C1.4)', () => {
    const later = (s: number) => (now = new Date(now.getTime() + s * 1000));
    const call = (
      app: Awaited<ReturnType<typeof buildApp>>,
      cookie: string,
      url: string,
      payload?: object,
    ) => app.inject({ method: 'POST', url, headers: { cookie }, ...(payload ? { payload } : {}) });
    const packs = async (id: number) =>
      (
        await db.execute<{ n: number }>(
          sql`select packs_available as n from users where id = ${id}`,
        )
      ).rows[0]!.n;

    it('relecture de sécurité : production sans code réseau refusée ; 3 jetons en attente au plus', async () => {
      await db.execute(
        sql`insert into feature_flags (key, enabled) values ('FEATURE_REWARDED_ADS', true)`,
      );
      const prod = await make({ NODE_ENV: 'production' });
      const p = await register(prod, 'Prod');
      expect((await call(prod, p.cookie, '/ads/reward/start')).statusCode).toBe(404);
      const app = await make({});
      const q = await register(app, 'Presse');
      for (let i = 0; i < 3; i++)
        expect((await call(app, q.cookie, '/ads/reward/start')).statusCode).toBe(200);
      expect((await call(app, q.cookie, '/ads/reward/start')).json().error).toBe(
        'rewarded_too_many',
      );
    });

    it('lot fermé : refusé', async () => {
      const app = await make({});
      const p = await register(app, 'Ferme');
      expect((await call(app, p.cookie, '/ads/reward/start')).statusCode).toBe(404);
    });

    it('jeton à usage unique, ni trop tôt ni expiré, +1 pack, 2 par jour pour le groupe lié', async () => {
      await db.execute(
        sql`insert into feature_flags (key, enabled) values ('FEATURE_REWARDED_ADS', true)`,
      );
      const app = await make({});
      const a = await register(app, 'Alpha');
      const b = await register(app, 'Beta');
      await db.execute(sql`insert into discord_accounts (discord_id, username) values ('99', 'x')`);
      await db.execute(sql`
        insert into discord_links (discord_id, user_id, is_primary) values ('99', ${a.id}, true), ('99', ${b.id}, false)
      `);
      const before = await packs(a.id);
      const t1 = (await call(app, a.cookie, '/ads/reward/start')).json();
      expect(t1).toMatchObject({ left: 2, minSeconds: 15 });
      // Trop tôt : la pub n'a pas pu être regardée.
      later(5);
      expect(
        (await call(app, a.cookie, '/ads/reward/claim', { token: t1.token })).json().error,
      ).toBe('rewarded_too_early');
      later(15);
      expect((await call(app, a.cookie, '/ads/reward/claim', { token: t1.token })).json()).toEqual({
        packsAvailable: before + 1,
      });
      // Jeton déjà consommé, ou d'un autre joueur.
      expect(
        (await call(app, a.cookie, '/ads/reward/claim', { token: t1.token })).json().error,
      ).toBe('rewarded_invalid_token');
      const t2 = (await call(app, b.cookie, '/ads/reward/start')).json();
      expect(
        (await call(app, a.cookie, '/ads/reward/claim', { token: t2.token })).json().error,
      ).toBe('rewarded_invalid_token');
      later(20);
      expect((await call(app, b.cookie, '/ads/reward/claim', { token: t2.token })).statusCode).toBe(
        200,
      );
      // 2 par jour pour tout le groupe : la 3e est refusée, même pour l'autre compte.
      expect((await call(app, a.cookie, '/ads/reward/start')).json().error).toBe(
        'rewarded_daily_limit',
      );
      // Jeton expiré (plus de 10 minutes) : refusé.
      now = fromParis(2026, 11, 28, 9);
      const t3 = (await call(app, a.cookie, '/ads/reward/start')).json();
      later(700);
      expect(
        (await call(app, a.cookie, '/ads/reward/claim', { token: t3.token })).json().error,
      ).toBe('rewarded_expired');
    });
  });
});

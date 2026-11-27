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
  const now = fromParis(2026, 11, 27, 12);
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
    await db.execute(sql`truncate users, feature_flags restart identity cascade`);
    await db.execute(sql`insert into feature_flags (key, enabled) values ('FEATURE_ADS', true)`);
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
    expect(cfg.units.codex).toBe('/12345678/pixpedia_codex');
  });

  it('lot coupé : désactivé', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_ADS'`);
    const app = await make({});
    expect((await app.inject({ url: '/ads/config' })).json().enabled).toBe(false);
  });
});

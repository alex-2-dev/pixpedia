import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, economyConfig, type Db, type Settings } from '@pixpedia/db';
import { buildApp } from './app';
import { requireFlag } from './routes/settings';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Socle : feature flags et économie (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db);
    app = await buildApp({ db, rateLimit: false, cookieSecure: false, settings });
    // Route de test protégée par un drapeau.
    app.get(
      '/test/seasons',
      { preHandler: requireFlag(settings, 'FEATURE_SEASONS') },
      async () => ({ ok: true }),
    );
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate users, feature_flags, economy_config restart identity cascade`);
    settings.invalidate();
  });

  async function register(username: string, admin = false): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        email: `${username}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.statusCode).toBe(201);
    if (admin) await db.execute(sql`update users set role = 'admin' where username = ${username}`);
    const cookie = res.cookies.find((c) => c.name === 'pixpedia_session')!;
    return `${cookie.name}=${cookie.value}`;
  }

  it('tous les drapeaux sont coupés par défaut', async () => {
    const res = await app.inject({ url: '/flags' });
    expect(res.statusCode).toBe(200);
    const { flags } = res.json<{ flags: Record<string, boolean> }>();
    expect(Object.values(flags).every((v) => v === false)).toBe(true);
  });

  it('un admin active un drapeau sans redéployer, et le change est journalisé', async () => {
    const player = await register('Joueur');
    const admin = await register('Modo', true);

    expect(
      (await app.inject({ url: '/test/seasons', headers: { cookie: player } })).statusCode,
    ).toBe(404);

    const denied = await app.inject({
      method: 'PUT',
      url: '/admin/flags/FEATURE_SEASONS',
      headers: { cookie: player },
      payload: { enabled: true },
    });
    expect(denied.statusCode).toBe(403);

    const put = await app.inject({
      method: 'PUT',
      url: '/admin/flags/FEATURE_SEASONS',
      headers: { cookie: admin },
      payload: { enabled: true },
    });
    expect(put.statusCode).toBe(200);

    expect(
      (await app.inject({ url: '/test/seasons', headers: { cookie: player } })).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: '/flags' })).json().flags.FEATURE_SEASONS).toBe(true);

    const list = await app.inject({ url: '/admin/flags', headers: { cookie: admin } });
    const seasons = list.json().flags.find((f: { key: string }) => f.key === 'FEATURE_SEASONS');
    expect(seasons).toMatchObject({ enabled: true, updatedBy: 'Modo' });

    const log = await db.execute(sql`select action, details from moderation_log`);
    expect(log.rows).toEqual([
      { action: 'flag', details: { key: 'FEATURE_SEASONS', enabled: true } },
    ]);
  });

  it('les admins passent un drapeau coupé, pour tester avant d’ouvrir', async () => {
    const admin = await register('Modo', true);
    expect(
      (await app.inject({ url: '/test/seasons', headers: { cookie: admin } })).statusCode,
    ).toBe(200);
  });

  it('refuse un drapeau inconnu ou une valeur invalide', async () => {
    const admin = await register('Modo', true);
    const unknown = await app.inject({
      method: 'PUT',
      url: '/admin/flags/FEATURE_CASINO',
      headers: { cookie: admin },
      payload: { enabled: true },
    });
    expect(unknown.statusCode).toBe(404);
    const invalid = await app.inject({
      method: 'PUT',
      url: '/admin/flags/FEATURE_DUEL',
      headers: { cookie: admin },
      payload: { enabled: 'oui' },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('donne les réglages effectifs, saison > global > défaut, avec leur source', async () => {
    const admin = await register('Modo', true);
    await db.insert(economyConfig).values([
      { key: 'recycle.weeklyCap', value: 800, seasonId: null },
      { key: 'recycle.weeklyCap', value: 900, seasonId: 1 },
      { key: 'shop.weeklyLimit', value: 'invalide', seasonId: null },
    ]);
    const res = await app.inject({ url: '/admin/economy?season=1', headers: { cookie: admin } });
    expect(res.statusCode).toBe(200);
    const entries = new Map(
      res
        .json<{ entries: { key: string; value: unknown; source: string }[] }>()
        .entries.map((e) => [e.key, e]),
    );
    expect(entries.get('recycle.weeklyCap')).toMatchObject({ value: 900, source: 'season' });
    expect(entries.get('shop.weeklyLimit')).toMatchObject({ value: 10, source: 'default' });

    settings.invalidate();
    expect((await settings.economy(null))['recycle.weeklyCap']).toBe(800);
    expect((await settings.economy(1))['recycle.weeklyCap']).toBe(900);
  });
});

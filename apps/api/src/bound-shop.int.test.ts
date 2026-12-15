import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { DEFAULT_BOUND_SHOP_OFFERS, boundShopCosmetic } from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { DEFAULT_SHOP_OFFERS, offerCosmetic } from './services/octets-shop';

const url = process.env.TEST_DATABASE_URL;

/**
 * Boutique d'éclats liés (15/12, `FEATURE_BOUND_SHOP`) : objets de profil fixes payés en éclats
 * liés, débit journalisé, jamais deux fois, jamais à découvert, lot coupé = 404.
 */
describe.skipIf(!url)('Boutique d’éclats liés (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-12-15T18:00:00Z');

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
    app = await buildApp({ db, rateLimit: false, cookieSecure: false, settings, now: () => now });
  });

  afterAll(async () => {
    await settleAchievements();
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await settleAchievements();
    await db.execute(sql`truncate users, feature_flags, economy_config restart identity cascade`);
  });

  async function player(name: string, boundShards: number) {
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
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    const id = res.json().user.id as number;
    await db.execute(sql`update users set bound_shards = ${boundShards} where id = ${id}`);
    return { cookie: `${c.name}=${c.value}`, id };
  }
  const call = (cookie: string, method: 'GET' | 'POST', path: string) =>
    app.inject({ method, url: path, headers: { cookie } });

  it('lot coupé : 404 pour un joueur', async () => {
    const p = await player('Ferme', 1000);
    expect((await call(p.cookie, 'GET', '/shop/bound')).statusCode).toBe(404);
    expect((await call(p.cookie, 'POST', '/shop/bound/cadre-cristal')).statusCode).toBe(404);
  });

  it('achat : débit des éclats liés, objet à soi, journal ; ni deux fois ni à découvert', async () => {
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_BOUND_SHOP', true)`,
    );
    const p = await player('Recycleur', 450);
    const list = (await call(p.cookie, 'GET', '/shop/bound')).json();
    expect(list.boundShards).toBe(450);
    expect(list.offers).toHaveLength(DEFAULT_BOUND_SHOP_OFFERS.length);
    expect(list.offers.find((o: { code: string }) => o.code === 'cadre-cristal')).toMatchObject({
      price: 400,
      owned: false,
      ref: 'shop:frame:cristal',
    });

    const buy = await call(p.cookie, 'POST', '/shop/bound/cadre-cristal');
    expect(buy.statusCode, buy.body).toBe(200);
    expect(buy.json()).toEqual({ boundShards: 50, code: 'cadre-cristal' });
    const { rows } = await db.execute<{ cosmetic_ref: string; kind: string }>(
      sql`select cosmetic_ref, kind from user_cosmetics where user_id = ${p.id}`,
    );
    expect(rows).toEqual([{ cosmetic_ref: 'shop:frame:cristal', kind: 'frame' }]);
    const { rows: ledger } = await db.execute<{ currency: string; delta: number; reason: string }>(
      sql`select currency, delta, reason from currency_ledger where user_id = ${p.id}`,
    );
    expect(ledger).toEqual([{ currency: 'bound_shards', delta: -400, reason: 'bound_shop' }]);

    await db.execute(sql`update users set bound_shards = 1000 where id = ${p.id}`);
    const again = await call(p.cookie, 'POST', '/shop/bound/cadre-cristal');
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('offer_already_owned');
    await db.execute(sql`update users set bound_shards = 10 where id = ${p.id}`);
    const poor = await call(p.cookie, 'POST', '/shop/bound/dos-cristal');
    expect(poor.json().error).toBe('not_enough_bound_shards');
    expect((await call(p.cookie, 'POST', '/shop/bound/inconnu')).statusCode).toBe(404);
    const { rows: after } = await db.execute<{ bound_shards: number; shards: number }>(
      sql`select bound_shards, shards from users where id = ${p.id}`,
    );
    expect(after[0]!.bound_shards).toBe(10);
  });

  it('jamais un objet déjà vendu en Octets', () => {
    const octets = new Set(
      DEFAULT_SHOP_OFFERS.map((o) => offerCosmetic(o.kind, o.ref)?.ref).filter(Boolean),
    );
    for (const o of DEFAULT_BOUND_SHOP_OFFERS)
      expect(octets.has(boundShopCosmetic(o).ref)).toBe(false);
  });
});

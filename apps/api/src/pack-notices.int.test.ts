import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@pixpedia/db';
import { defaultEventConfig } from '@pixpedia/shared';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { buildApp } from './app';
import type { PushGateway, PushMessage } from './services/push';

const url = process.env.TEST_DATABASE_URL;
const TOKEN = 'jeton-interne';
// Navigateur factice : clés au bon format.
const sub = (n: number, host = 'fcm.googleapis.com') => ({
  endpoint: `https://${host}/fcm/send/${n}`,
  p256dh: 'B'.repeat(87),
  auth: 'a'.repeat(22),
});

describe.skipIf(!url)('Alertes de packs (intégration, FEATURE_PACK_ALERTS)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  // 12 h à Paris (heure d'hiver).
  let now = new Date('2026-12-21T11:00:00Z');
  let sent: { endpoint: string; message: PushMessage }[] = [];
  const gone = new Set<string>();
  const push: PushGateway = {
    publicKey: 'cle-publique',
    async send(t, message) {
      if (gone.has(t.endpoint)) return 'gone';
      sent.push({ endpoint: t.endpoint, message });
      return 'sent';
    },
  };

  beforeAll(async () => {
    const c = createDb(url!);
    db = c.db;
    end = () => c.pool.end();
    await migrate(db, {
      migrationsFolder: new URL('../../../packages/db/drizzle', import.meta.url).pathname,
    });
    app = await buildApp({
      db,
      now: () => now,
      cookieSecure: false,
      push,
      internal: { token: TOKEN, allowedIps: '127.0.0.1', render: {} as never },
    });
  });
  afterAll(async () => {
    await db.execute(sql`delete from feature_flags where key = 'FEATURE_PACK_ALERTS'`);
    await app.close();
    await end();
  });
  beforeEach(async () => {
    now = new Date('2026-12-21T11:00:00Z');
    sent = [];
    gone.clear();
    await db.execute(
      sql`truncate users, seasons, events, discord_accounts, bot_webhooks restart identity cascade`,
    );
    await db.execute(sql`
      insert into feature_flags (key, enabled) values ('FEATURE_PACK_ALERTS', true)
      on conflict (key) do update set enabled = true
    `);
  });

  let ip = 0;
  async function player(name: string) {
    const res = await app.inject({
      // Une adresse par inscription (limite d'inscriptions par adresse).
      remoteAddress: `10.0.0.${++ip}`,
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
    const c = res.cookies[0]!;
    return { id: res.json().user.id as number, cookie: `${c.name}=${c.value}` };
  }
  const call = (
    cookie: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    payload?: object,
  ) => app.inject({ method, url: path, headers: { cookie }, ...(payload ? { payload } : {}) });
  const run = async () =>
    (
      await app.inject({
        method: 'POST',
        url: '/internal/pack-notices/run',
        headers: { authorization: `Bearer ${TOKEN}` },
      })
    ).json();
  const later = (hours: number) => (now = new Date(now.getTime() + hours * 3_600_000));
  const refill = (id: number) =>
    db.execute(
      sql`update users set packs_available = 10, packs_updated_at = ${now.toISOString()}::timestamptz where id = ${id}`,
    );

  it('pop-up : stock plein montré une fois, puis seulement quand il se remplit à nouveau', async () => {
    const a = await player('Alice');
    const first = (await call(a.cookie, 'GET', '/me/pack-notices')).json();
    expect(first.fresh).toBe(true);
    expect(first.items).toMatchObject([{ kind: 'stock', count: 10, path: '/' }]);
    await call(a.cookie, 'POST', '/me/pack-notices/shown', { keys: [first.items[0].key] });
    expect((await call(a.cookie, 'GET', '/me/pack-notices')).json().fresh).toBe(false);
    later(1);
    await refill(a.id);
    expect((await call(a.cookie, 'GET', '/me/pack-notices')).json().fresh).toBe(true);
  });

  it('lot fermé : rien à montrer, rien à envoyer', async () => {
    const a = await player('Alice');
    await call(a.cookie, 'PUT', '/me/push', sub(1));
    await db.execute(
      sql`update feature_flags set enabled = false where key = 'FEATURE_PACK_ALERTS'`,
    );
    const closed = await buildApp({
      db,
      now: () => now,
      cookieSecure: false,
      push,
      internal: { token: TOKEN, allowedIps: '127.0.0.1', render: {} as never },
    });
    try {
      const res = await closed.inject({ url: '/me/pack-notices', headers: { cookie: a.cookie } });
      expect(res.json()).toEqual({ items: [], fresh: false });
      const r = await closed.inject({
        method: 'POST',
        url: '/internal/pack-notices/run',
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(r.json()).toEqual({ players: 0, devices: 0, discord: 0 });
    } finally {
      await closed.close();
    }
  });

  it('téléphone : une fois par nouveauté, 3 par jour, 3 h d’écart, silence la nuit', async () => {
    const a = await player('Alice');
    expect((await call(a.cookie, 'PUT', '/me/push', sub(1))).statusCode).toBe(200);
    expect(await run()).toEqual({ players: 1, devices: 1, discord: 0 });
    expect(sent[0]!.message.title).toBe('Ton stock de packs est plein !');
    expect(await run()).toMatchObject({ players: 0 });
    // Du nouveau, mais trop tôt.
    later(1);
    await refill(a.id);
    expect(await run()).toMatchObject({ players: 0 });
    later(2);
    expect(await run()).toMatchObject({ players: 1 });
    later(3);
    await refill(a.id);
    expect(await run()).toMatchObject({ players: 1 });
    // 4e du jour : non (21 h).
    later(3);
    await refill(a.id);
    expect(await run()).toMatchObject({ players: 0 });
    // Nuit : non ; 9 h le lendemain : oui.
    later(5);
    expect(await run()).toMatchObject({ players: 0 });
    later(7);
    expect(await run()).toMatchObject({ players: 1 });
    expect(sent).toHaveLength(4);
  });

  it('déjà vu dans le jeu : rien sur le téléphone', async () => {
    const a = await player('Alice');
    await call(a.cookie, 'PUT', '/me/push', sub(1));
    const { items } = (await call(a.cookie, 'GET', '/me/pack-notices')).json();
    await call(a.cookie, 'POST', '/me/pack-notices/shown', { keys: [items[0].key] });
    expect(await run()).toMatchObject({ players: 0 });
  });

  it('saison et événement : regroupés, et plus rien une fois ouverts', async () => {
    const a = await player('Alice');
    await db.execute(sql`
      insert into feature_flags (key, enabled) values ('FEATURE_SEASONS', true), ('FEATURE_EVENTS', true)
      on conflict (key) do update set enabled = true
    `);
    const other = await buildApp({
      db,
      now: () => now,
      cookieSecure: false,
      push,
      internal: { token: TOKEN, allowedIps: '127.0.0.1', render: {} as never },
    });
    try {
      await db.execute(sql`
        insert into seasons (code, number, name, theme_slug, starts_at, status)
        values ('S1', 1, 'CONSOLE WARS', 'console-wars', '2026-12-20T18:00:00Z', 'active')
      `);
      const base = defaultEventConfig('thematic');
      await db.execute(sql`
        insert into events (code, name, type, status, starts_at, ends_at, config)
        values ('LANCEMENT', 'INSERT COIN', 'thematic', 'active', '2026-12-20T18:00:00Z', '2027-01-03T23:00:00Z',
          ${JSON.stringify({ ...base, pool: { genres: ['racing'], themes: [], franchises: [], platforms: [], dailyPacks: 2 }, economy: { ...base.economy, accountAgeDays: 0 } })}::jsonb)
      `);
      const { items } = (
        await other.inject({ url: '/me/pack-notices', headers: { cookie: a.cookie } })
      ).json();
      // 12 h : créneaux de minuit, 6 h et 12 h arrivés.
      expect(items).toMatchObject([
        { kind: 'stock', count: 10 },
        { kind: 'season', count: 3, name: 'CONSOLE WARS', path: '/saison' },
        { kind: 'event', count: 2, name: 'INSERT COIN', path: '/evenements/LANCEMENT' },
      ]);
      await db.execute(sql`
        insert into season_packs_daily (user_id, season_id, day, opened) select ${a.id}, id, '2026-12-21', 3 from seasons
      `);
      await db.execute(
        sql`update users set packs_available = 0, packs_updated_at = ${now.toISOString()}::timestamptz`,
      );
      const after = (
        await other.inject({ url: '/me/pack-notices', headers: { cookie: a.cookie } })
      ).json();
      expect(after.items.map((i: { kind: string }) => i.kind)).toEqual(['event']);
    } finally {
      await other.close();
      await db.execute(
        sql`delete from feature_flags where key in ('FEATURE_SEASONS', 'FEATURE_EVENTS')`,
      );
    }
  });

  it('Discord : message privé pour qui a activé les rappels, compte principal', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await db.execute(sql`
      insert into discord_accounts (discord_id, username, dm_season_reminder) values ('51', 'alice', true), ('52', 'bruno', false)
    `);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary) values ('51', ${a.id}, true), ('52', ${b.id}, true)
    `);
    expect(await run()).toEqual({ players: 1, devices: 0, discord: 1 });
    const { rows } = await db.execute<{ event: string; payload: { discordId: string } }>(
      sql`select event, payload from bot_webhooks where event = 'pack_notice'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload.discordId).toBe('51');
    expect((await call(a.cookie, 'GET', '/me/push')).json()).toEqual({
      publicKey: 'cle-publique',
      discord: true,
    });
  });

  it('appareils : adresse contrôlée, suit le compte connecté, retirée si morte', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    for (const host of ['api', 'evil.fr', 'fcm.googleapis.com.evil.fr'])
      expect((await call(a.cookie, 'PUT', '/me/push', sub(1, host))).statusCode).toBe(400);
    await call(a.cookie, 'PUT', '/me/push', sub(1));
    await call(b.cookie, 'PUT', '/me/push', sub(1));
    const owners = async () =>
      (await db.execute<{ user_id: number }>(sql`select user_id from push_subscriptions`)).rows;
    expect(await owners()).toEqual([{ user_id: b.id }]);
    // On ne retire pas l'appareil d'un autre.
    await call(a.cookie, 'DELETE', '/me/push', { endpoint: sub(1).endpoint });
    expect(await owners()).toHaveLength(1);
    expect(
      (await call(b.cookie, 'POST', '/me/push/test', { endpoint: sub(1).endpoint })).statusCode,
    ).toBe(200);
    gone.add(sub(1).endpoint);
    await run();
    expect(await owners()).toEqual([]);
  });
});

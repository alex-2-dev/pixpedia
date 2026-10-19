import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, deliverBotWebhooks, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Discord dans le dashboard : le bot est simulé (API de contrôle). Aperçu puis application du
 * serveur, bot hors ligne, annonces programmées envoyées à leur heure, droits du modérateur.
 */
describe.skipIf(!url)('Dashboard admin : Discord (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let offline: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');
  const calls: { path: string; body: unknown; auth: string | null }[] = [];

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    const fakeBot = (async (
      input: string,
      init?: { body?: string; headers?: Record<string, string> },
    ) => {
      const path = new URL(input).pathname;
      const body = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({ path, body, auth: init?.headers?.authorization ?? null });
      if (path === '/control/health') {
        return Response.json({
          online: true,
          latencyMs: 42,
          guild: 'Pixpedia',
          uptimeSec: 60,
          lastErrors: [],
          recentCommands: [],
        });
      }
      if (path === '/control/setup') {
        const apply = body.mode === 'apply';
        return Response.json({
          summary: apply ? '2 créés, 1 laissé tel quel' : '2 à créer, 1 déjà là',
          changes: [
            { kind: 'role', name: 'Joueur vérifié', action: apply ? 'create' : 'create' },
            { kind: 'channel', name: '#drops', action: 'create' },
            { kind: 'channel', name: '#règles', action: 'keep' },
          ],
        });
      }
      if (path === '/control/roles-sync') return Response.json({ synced: body.discordId ? 1 : 12 });
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    const base = {
      db,
      rateLimit: false,
      cookieSecure: false,
      settings: createSettings(db, 0),
      now: () => now,
    };
    app = await buildApp({
      ...base,
      botControl: { url: 'http://bot:3200', token: 'jeton', fetch: fakeBot },
    });
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    offline = await buildApp({
      ...base,
      botControl: { url: 'http://bot:3200', token: 'jeton', fetch: down },
    });
  });

  afterAll(async () => {
    await app?.close();
    await offline?.close();
    await end?.();
  });

  beforeEach(async () => {
    now = new Date('2026-10-20T08:00:00Z');
    calls.length = 0;
    await db.execute(sql`truncate users, moderation_log, bot_webhooks restart identity cascade`);
  });

  async function staff(name: string, role: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: name,
        email: `${name.toLowerCase()}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const id = res.json().user.id as number;
    await db.execute(sql`update users set role = ${role} where id = ${id}`);
    return staffCookie(db, id);
  }

  it('état du bot, aperçu puis application du serveur (journalisée), rôles', async () => {
    const cookie = await staff('Admin', 'admin');
    const call = (method: 'GET' | 'POST', path: string, payload?: object) =>
      app.inject({ method, url: path, headers: { cookie }, ...(payload ? { payload } : {}) });
    expect((await call('GET', '/admin/discord/bot')).json()).toMatchObject({
      configured: true,
      online: true,
      latencyMs: 42,
    });
    const preview = (await call('POST', '/admin/discord/setup', { mode: 'preview' })).json();
    expect(preview.changes).toHaveLength(3);
    // L'aperçu ne va pas au journal métier ; l'application, si.
    await call('POST', '/admin/discord/setup', { mode: 'apply' });
    const { rows } = await db.execute<{ action: string; details: { changed: number } }>(
      sql`select action, details from moderation_log where action = 'discord_setup'`,
    );
    expect(rows).toMatchObject([{ details: { changed: 2 } }]);
    expect(calls.filter((c) => c.path === '/control/setup').map((c) => c.body)).toEqual([
      { mode: 'preview', prune: false },
      { mode: 'apply', prune: false },
    ]);
    expect(calls.every((c) => c.auth === 'Bearer jeton')).toBe(true);
    expect((await call('POST', '/admin/discord/roles-sync', {})).json()).toEqual({ synced: 12 });
  });

  it('bot hors ligne : état lisible, actions refusées proprement', async () => {
    const cookie = await staff('Admin', 'admin');
    expect(
      (await offline.inject({ url: '/admin/discord/bot', headers: { cookie } })).json(),
    ).toMatchObject({
      configured: true,
      online: false,
    });
    const r = await offline.inject({
      method: 'POST',
      url: '/admin/discord/setup',
      headers: { cookie },
      payload: { mode: 'preview' },
    });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: 'bot_offline' });
  });

  it('annonces : programmées, envoyées à leur heure, annulables ; modérateur en lecture seule', async () => {
    const cookie = await staff('Admin', 'admin');
    const later = new Date(now.getTime() + 3_600_000);
    await app.inject({
      method: 'POST',
      url: '/admin/discord/announcements',
      headers: { cookie },
      payload: {
        title: 'Saison 1',
        body: 'La saison 1 commence demain !',
        at: later.toISOString(),
      },
    });
    await app.inject({
      method: 'POST',
      url: '/admin/discord/announcements',
      headers: { cookie },
      payload: { title: 'À annuler', body: 'Rien à voir.', at: later.toISOString() },
    });
    let list = (
      await app.inject({ url: '/admin/discord/announcements', headers: { cookie } })
    ).json().announcements;
    expect(list).toHaveLength(2);
    await app.inject({
      method: 'POST',
      url: `/admin/discord/announcements/${list[1].id}/cancel`,
      headers: { cookie },
    });
    const sent: string[] = [];
    const fake = (async (_u: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body).data.title);
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    // Pas avant l'heure.
    await deliverBotWebhooks(db, { url: 'http://bot', secret: 's', now, fetch: fake });
    expect(sent).toEqual([]);
    await deliverBotWebhooks(db, {
      url: 'http://bot',
      secret: 's',
      now: new Date(later.getTime() + 1000),
      fetch: fake,
    });
    expect(sent).toEqual(['Saison 1']);
    list = (await app.inject({ url: '/admin/discord/announcements', headers: { cookie } })).json()
      .announcements;
    expect(list).toHaveLength(1);
    expect(list[0].sentAt).not.toBeNull();

    const modo = await staff('Modo', 'moderator');
    expect(
      (await app.inject({ url: '/admin/discord/announcements', headers: { cookie: modo } }))
        .statusCode,
    ).toBe(200);
    const denied = await app.inject({
      method: 'POST',
      url: '/admin/discord/announcements',
      headers: { cookie: modo },
      payload: { title: 'Interdit', body: 'Pas pour toi.' },
    });
    expect(denied.statusCode).toBe(403);
  });
});

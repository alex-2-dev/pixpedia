import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, deliverBotWebhooks, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { announcementHash } from '@pixpedia/shared';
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
      if (path === '/control/member/4242') return Response.json({ member: true });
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
    await db.execute(
      sql`truncate users, moderation_log, bot_webhooks, announcement_tests, discord_rules restart identity cascade`,
    );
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
    // Versions déjà testées (le test obligatoire est vérifié dans le test suivant).
    for (const [title, body] of [
      ['Saison 1', 'La saison 1 commence demain !'],
      ['À annuler', 'Rien à voir.'],
    ] as const) {
      await db.execute(sql`
        insert into announcement_tests (hash, tested_by)
        values (${announcementHash({ title, body, imageUrl: null, button: null, mention: false, everyone: false })}, 'Admin')
      `);
    }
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

  it('test obligatoire (25/10) : Publier refusé sans test de cette version, test dans #staff-annonces-test', async () => {
    const cookie = await staff('Admin', 'admin');
    const a = {
      title: 'Bienvenue sur le serveur Pixpedia !',
      body: 'Lie ton compte pour tes rôles.',
      imageUrl: 'https://jeu.test/pixpedia/brand/pixpedia-logo-fond-sombre.png',
      button: { label: 'Lier mon compte', url: '/moi/comptes-lies' },
      mention: true,
    };
    const publish = (payload: object) =>
      app.inject({
        method: 'POST',
        url: '/admin/discord/announcements',
        headers: { cookie },
        payload,
      });
    expect((await publish(a)).json()).toEqual({ error: 'announcement_test_required' });
    const test = await app.inject({
      method: 'POST',
      url: '/admin/discord/announcements/test',
      headers: { cookie },
      payload: a,
    });
    expect(test.statusCode).toBe(200);
    const { rows } = await db.execute<{ payload: { channel: string; test: boolean } }>(
      sql`select payload from bot_webhooks where event = 'announcement'`,
    );
    expect(rows).toEqual([
      { payload: expect.objectContaining({ channel: 'staff-annonces-test', test: true }) },
    ]);
    // Version modifiée après le test : refusée ; version testée : acceptée, vers #annonces.
    expect((await publish({ ...a, body: 'Texte changé.' })).statusCode).toBe(409);
    expect((await publish(a)).statusCode).toBe(200);
    const { rows: after } = await db.execute<{ payload: { channel: string } }>(
      sql`select payload from bot_webhooks where event = 'announcement' order by id`,
    );
    expect(after.map((r) => r.payload.channel)).toEqual(['staff-annonces-test', 'annonces']);
    // Journal admin : le test et la publication.
    const { rows: log } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from moderation_log where details::text like '%announcements%'`,
    );
    expect(log[0]!.n).toBeGreaterThanOrEqual(2);
  });

  it('règles : versions journalisées, la dernière servie au bot', async () => {
    const cookie = await staff('Admin', 'admin');
    const first = (await app.inject({ url: '/admin/discord/rules', headers: { cookie } })).json();
    expect(first.current.version).toBe(0);
    expect(first.current.fr).toHaveLength(11);
    const put = await app.inject({
      method: 'PUT',
      url: '/admin/discord/rules',
      headers: { cookie },
      payload: {
        fr: [...first.current.fr.slice(0, 10), 'Règle 11 changée.'],
        en: first.current.en,
      },
    });
    expect(put.json()).toEqual({ version: 1 });
    const bad = await app.inject({
      method: 'PUT',
      url: '/admin/discord/rules',
      headers: { cookie },
      payload: { fr: ['Une seule règle.'], en: ['One.', 'Two.'] },
    });
    expect(bad.statusCode).toBe(400);
    const again = (await app.inject({ url: '/admin/discord/rules', headers: { cookie } })).json();
    expect(again.current).toMatchObject({ version: 1 });
    expect(again.current.fr[10]).toBe('Règle 11 changée.');
  });

  it('accueil : présence sur le serveur demandée au bot, inconnue s’il est hors ligne', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Presence',
        email: 'presence@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    const get = async (from: typeof app) =>
      (
        await from.inject({
          url: '/me/discord-status',
          headers: { cookie: `${c.name}=${c.value}` },
        })
      ).json();
    expect(await get(app)).toEqual({ linked: false, inGuild: null });
    await db.execute(
      sql`insert into discord_accounts (discord_id, username) values ('4242', 'presence')`,
    );
    await db.execute(
      sql`insert into discord_links (discord_id, user_id, is_primary) values ('4242', ${res.json().user.id}, true)`,
    );
    expect(await get(app)).toEqual({ linked: true, inGuild: true });
    expect(await get(offline)).toEqual({ linked: true, inGuild: null });
    expect((await app.inject({ url: '/me/discord-status' })).statusCode).toBe(401);
  });
});

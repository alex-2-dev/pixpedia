import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, signBotPayload, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import type { InternalConfig } from './routes/internal-discord';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;
const TOKEN = 'jeton-de-service-du-bot';
const SECRET = 'secret-des-webhooks';

/**
 * Retours de la bêta (D6) : posts du forum #bugs reçus par l'API interne (jeton + signature),
 * 5 par jour et par membre, captures de 5 Mo au plus ; statut et fusion dans le dashboard,
 * renvoyés au bot (tag du post, réponse dans le fil).
 */
describe.skipIf(!url)('Retours Discord → dashboard (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-25T10:00:00Z');
  const internal: InternalConfig = {
    token: TOKEN,
    allowedIps: '127.0.0.1,::1',
    webhookSecret: SECRET,
    render: {
      url: undefined,
      token: TOKEN,
      webUrl: '',
      apiUrl: '',
      cacheDir: '/tmp/px-render-test',
    },
  };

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
      now: () => now,
      internal,
    });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    now = new Date('2026-10-25T10:00:00Z');
    await db.execute(sql`truncate users, feedback, bot_webhooks restart identity cascade`);
  });

  const post = (payload: object, sign = true, path = '/internal/discord/feedback') => {
    const body = JSON.stringify(payload);
    const ts = Math.floor(now.getTime() / 1000);
    return app.inject({
      method: 'POST',
      url: path,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
        'x-pixpedia-timestamp': String(ts),
        'x-pixpedia-signature': sign ? signBotPayload(SECRET, ts, body) : 'sha256=faux',
      },
      payload: body,
    });
  };
  const bug = (thread: string, extra: object = {}) => ({
    threadId: thread,
    title: 'Le pack ne s’ouvre pas',
    body: 'Sur iPhone, rien ne se passe au toucher.',
    tags: ['iPhone', 'packs'],
    discordId: '42',
    username: 'alice#0',
    attachments: [],
    ...extra,
  });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  ).toString('base64');

  it('signature, un retour par fil, captures, 50 posts par jour', async () => {
    expect((await post(bug('100'), false)).statusCode).toBe(401);
    const first = await post(
      bug('100', { attachments: [{ name: 'a.png', mime: 'image/png', data: png }] }),
    );
    expect(first.json()).toEqual({ id: 1, replayed: false });
    // Rejoué (le bot redémarre) : même retour.
    expect((await post(bug('100'))).json()).toEqual({ id: 1, replayed: true });
    expect(
      (
        await post(
          bug('101', {
            attachments: [{ name: 'x.exe', mime: 'application/octet-stream', data: png }],
          }),
        )
      ).json(),
    ).toMatchObject({ error: 'feedback_attachment_type' });
    const big = Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64');
    expect(
      (await post(bug('102', { attachments: [{ name: 'b.png', mime: 'image/png', data: big }] })))
        .statusCode,
    ).toBe(413);
    // Garde-fou large : 50 par jour et par membre ; l'historique récupéré n'est pas compté.
    for (let t = 103; t < 152; t++) expect((await post(bug(String(t)))).statusCode).toBe(200);
    expect((await post(bug('152'))).json()).toMatchObject({ error: 'feedback_daily_limit' });
    expect((await post(bug('153', { backfill: true }))).statusCode).toBe(200);
    const { rows } = await db.execute(
      sql`select source, tags, user_id from feedback where discord_thread_id = '100'`,
    );
    expect(rows).toEqual([{ source: 'discord', tags: ['iPhone', 'packs'], user_id: null }]);
  });

  it('dashboard : liste, capture, statut et fusion renvoyés au bot', async () => {
    await post(bug('200', { attachments: [{ name: 'a.png', mime: 'image/png', data: png }] }));
    await post(bug('201'));
    const reg = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Admin',
        email: 'admin@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const adminId = reg.json().user.id as number;
    await db.execute(sql`update users set role = 'admin' where id = ${adminId}`);
    const cookie = await staffCookie(db, adminId);
    const list = (await app.inject({ url: '/admin/feedback', headers: { cookie } })).json();
    const first = list.feedback.find((f: { id: number }) => f.id === 1);
    expect(first).toMatchObject({ source: 'discord', discordUsername: 'alice#0', username: null });
    expect(first.attachments).toHaveLength(1);
    const img = await app.inject({
      url: `/admin/feedback/1/attachments/${first.attachments[0]}`,
      headers: { cookie },
    });
    expect(img.headers['content-type']).toBe('image/png');

    const call = (path: string, payload: object) =>
      app.inject({ method: 'POST', url: path, headers: { cookie }, payload });
    expect(
      (await call('/admin/beta/feedback/1/status', { status: 'in_progress' })).statusCode,
    ).toBe(200);
    expect((await call('/admin/beta/feedback/2/merge', { into: 2 })).json()).toEqual({
      error: 'feedback_merge_self',
    });
    expect((await call('/admin/beta/feedback/2/merge', { into: 1 })).statusCode).toBe(200);
    const { rows } = await db.execute<{ event: string; payload: Record<string, unknown> }>(
      sql`select event, payload from bot_webhooks order by id`,
    );
    expect(rows.map((r) => r.payload)).toEqual([
      expect.objectContaining({
        threadId: '200',
        status: 'in_progress',
        tags: ['iPhone', 'packs', 'en cours'],
      }),
      expect.objectContaining({
        threadId: '201',
        status: 'duplicate',
        message: expect.stringContaining('n° 1'),
      }),
    ]);
    const { rows: merged } = await db.execute(
      sql`select status, merged_into::int as merged_into from feedback where id = 2`,
    );
    expect(merged).toEqual([{ status: 'duplicate', merged_into: 1 }]);
  });

  it('suggestions, salons bêta et conversations (31/10)', async () => {
    // Forum #suggestions : idée (ou équilibrage) ; salon #bêta-retours : un message = un retour.
    const idea = await post(
      bug('500', { title: 'Un mode draft', tags: ['équilibrage'], channel: 'suggestions' }),
    );
    expect(idea.statusCode).toBe(200);
    const beta = await post(
      bug('600', { title: 'Le duel rame', tags: [], channel: 'bêta-retours' }),
    );
    expect(beta.statusCode).toBe(200);
    const { rows } = await db.execute<{ kind: string; discord_channel: string; tags: string[] }>(
      sql`select kind, discord_channel, tags from feedback order by id`,
    );
    expect(rows).toEqual([
      { kind: 'balance', discord_channel: 'suggestions', tags: ['équilibrage'] },
      { kind: 'other', discord_channel: 'bêta-retours', tags: ['bêta'] },
    ]);
    // Conversation : réponses rattachées, rejouées sans doublon ; fil inconnu = 404 ; signature.
    const reply = (rootId: string, messageId: string, body: string, sign = true) =>
      post(
        {
          rootId,
          messageId,
          discordId: '43',
          username: 'modo',
          body,
          attachments: ['capture.png'],
        },
        sign,
        '/internal/discord/feedback/message',
      );
    expect((await reply('600', '601', 'Sur quel appareil ?')).statusCode).toBe(200);
    expect((await reply('600', '602', 'iPhone 13')).statusCode).toBe(200);
    expect((await reply('600', '602', 'iPhone 13 (modifié)')).statusCode).toBe(200);
    expect((await reply('999', '603', 'perdu')).statusCode).toBe(404);
    expect((await reply('600', '604', 'pirate', false)).statusCode).toBe(401);
    const { rows: conv } = await db.execute<{ body: string }>(
      sql`select body from feedback_messages order by id`,
    );
    expect(conv.map((r) => r.body)).toEqual(['Sur quel appareil ?', 'iPhone 13 (modifié)']);
  });
});

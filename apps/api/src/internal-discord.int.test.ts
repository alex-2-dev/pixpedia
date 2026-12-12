import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createDb,
  createSettings,
  deliverBotWebhooks,
  enqueueBotEvent,
  signBotPayload,
  verifyBotSignature,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { buildApp } from './app';
import type { InternalConfig } from './routes/internal-discord';

const url = process.env.TEST_DATABASE_URL;
const TOKEN = 'jeton-de-service-du-bot';

/**
 * API interne du bot (§25.3.4) : jeton et adresse obligatoires, aucune action de jeu, compte
 * actif du bot et compte principal ; webhooks sortants signés en HMAC.
 */
describe.skipIf(!url)('API interne du bot Discord (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let closed: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-10-20T08:00:00Z');
  const internal = (allowedIps: string): InternalConfig => ({
    token: TOKEN,
    allowedIps,
    render: {
      url: undefined,
      token: TOKEN,
      webUrl: '',
      apiUrl: '',
      cacheDir: '/tmp/px-render-test',
    },
  });

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
    const base = { db, rateLimit: false, cookieSecure: false, settings, now: () => now };
    app = await buildApp({ ...base, internal: internal('127.0.0.1,::1') });
    // Même API, mais le bot n'est attendu que depuis le réseau Docker.
    closed = await buildApp({ ...base, internal: internal('172.18.0.0/16') });
  });

  afterAll(async () => {
    await app?.close();
    await closed?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate users, seasons, discord_accounts, bot_webhooks, bot_commands_log restart identity cascade`,
    );
  });

  async function player(name: string) {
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
    return res.json().user.id as number;
  }
  const bot = (method: 'GET' | 'POST', path: string, payload?: object, token = TOKEN) =>
    app.inject({
      method,
      url: path,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload ? { payload } : {}),
    });

  it('sans jeton, mauvais jeton ou mauvaise adresse : refusé', async () => {
    expect((await bot('GET', '/internal/discord/predictions/open', undefined, '')).statusCode).toBe(
      401,
    );
    expect(
      (await bot('GET', '/internal/discord/predictions/open', undefined, 'faux')).statusCode,
    ).toBe(401);
    const outside = await closed.inject({
      url: '/internal/discord/predictions/open',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(outside.statusCode).toBe(403);
    expect((await bot('GET', '/internal/discord/predictions/open')).statusCode).toBe(200);
    // Chaque appel est noté (état du bot dans le back-office), après la réponse.
    await expect
      .poll(async () =>
        (
          await db.execute<{ status: number }>(sql`select status from bot_commands_log order by id`)
        ).rows
          .map((r) => r.status)
          .sort(),
      )
      .toEqual([200, 401, 401, 403]);
  });

  it('comptes, compte actif du bot (/switch), compte principal, rôles', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await db.execute(
      sql`insert into discord_accounts (discord_id, username) values ('42', 'alice')`,
    );
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary) values ('42', ${a}, true), ('42', ${b}, false)
    `);
    let acc = (await bot('GET', '/internal/discord/accounts/42')).json();
    expect(acc).toMatchObject({ primaryUserId: a, activeUserId: a, primaryChangesLeft: null });
    expect(acc.accounts).toHaveLength(2);
    acc = (await bot('POST', '/internal/discord/active/42', { userId: b })).json();
    expect(acc.activeUserId).toBe(b);
    // Le compte actif du bot ne change rien au principal ni au site.
    expect(acc.primaryUserId).toBe(a);
    const other = await player('Chloe');
    expect((await bot('POST', '/internal/discord/active/42', { userId: other })).statusCode).toBe(
      404,
    );
    acc = (await bot('POST', '/internal/discord/primary/42', { userId: b })).json();
    expect(acc.primaryUserId).toBe(b);
    const { rows } = await db.execute<{ event: string }>(sql`select event from bot_webhooks`);
    expect(rows.map((r) => r.event)).toEqual(['primary_changed']);
    expect((await bot('GET', '/internal/discord/roles/42')).json()).toMatchObject({
      userId: b,
      roles: ['verified'],
    });
    expect((await bot('GET', '/internal/discord/accounts/999')).statusCode).toBe(404);
  });

  it('rôle Top 100 gardé après la fin de la saison (classement archivé, audit B3)', async () => {
    const a = await player('Alice');
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('61', 'alice')`);
    await db.execute(
      sql`insert into discord_links (discord_id, user_id, is_primary) values ('61', ${a}, true)`,
    );
    // Saison terminée, Alice 3e du classement archivé ; aucune saison en cours.
    const { rows } = await db.execute<{ id: number }>(sql`
      insert into seasons (code, number, name, theme_slug, starts_at, ends_at, status)
      values ('S0', 0, 'PRESS START', 'press-start', '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z', 'ended')
      returning id
    `);
    await db.execute(sql`
      insert into season_awards (user_id, season_id, rank, kind) values (${a}, ${rows[0]!.id}, 3, 'top')
    `);
    const roles = (await bot('GET', '/internal/discord/roles/61')).json().roles as string[];
    expect(roles).toContain('top100');
    // Classé au-delà de 100 : pas de rôle.
    await db.execute(sql`update season_awards set rank = 150 where user_id = ${a}`);
    const after = (await bot('GET', '/internal/discord/roles/61')).json().roles as string[];
    expect(after).not.toContain('top100');
  });

  it('rappel de 18 h « stock plein » (01/11) : option activée, stock plein, lot ouvert', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await db.execute(sql`
      insert into discord_accounts (discord_id, username, dm_season_reminder)
      values ('51', 'alice', true), ('52', 'bruno', false)
    `);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary) values ('51', ${a}, true), ('52', ${b}, true)
    `);
    // Lot fermé : personne.
    expect((await bot('GET', '/internal/discord/reminders/stock')).json()).toEqual({
      reminders: [],
    });
    await db.execute(sql`
      insert into feature_flags (key, enabled) values ('FEATURE_STOCK_REMINDER', true)
      on conflict (key) do update set enabled = true
    `);
    try {
      // Stock plein (10/10 à l'inscription) et option activée : Alice seulement.
      expect((await bot('GET', '/internal/discord/reminders/stock')).json()).toEqual({
        reminders: [{ discordId: '51', username: 'Alice', available: 10, max: 10 }],
      });
      await db.execute(
        sql`update users set packs_available = 3, packs_updated_at = now() where id = ${a}`,
      );
      expect((await bot('GET', '/internal/discord/reminders/stock')).json().reminders).toEqual([]);
    } finally {
      await db.execute(sql`delete from feature_flags where key = 'FEATURE_STOCK_REMINDER'`);
    }
  });

  it('aucune action de jeu possible par l’API interne', async () => {
    for (const [method, path] of [
      ['POST', '/internal/discord/packs/open'],
      ['POST', '/internal/discord/trades'],
      ['POST', '/internal/discord/market/buy'],
      ['POST', '/internal/discord/packs/1'],
    ] as const) {
      expect((await bot(method, path, {})).statusCode).toBe(404);
    }
    // Rendu sans service de rendu : 503, jamais une erreur brute.
    const a = await player('Alice');
    const { rows } = await db.execute<{ id: number }>(sql`
      insert into user_cards (user_id, card_id, finish, quantity)
      select ${a}, id, 'normal', 1 from cards limit 1 returning id
    `);
    if (rows[0]) {
      expect((await bot('GET', `/internal/discord/render/card/${rows[0].id}.png`)).statusCode).toBe(
        503,
      );
    }
  });

  it('webhooks : signés, horodatés, une seule fois par clé', async () => {
    const body = '{"event":"card_drop_hof"}';
    const ts = Math.floor(now.getTime() / 1000);
    const sig = signBotPayload('secret', ts, body);
    expect(verifyBotSignature('secret', { signature: sig, timestamp: String(ts), body }, now)).toBe(
      true,
    );
    expect(verifyBotSignature('autre', { signature: sig, timestamp: String(ts), body }, now)).toBe(
      false,
    );
    expect(
      verifyBotSignature(
        'secret',
        { signature: sig, timestamp: String(ts), body: `${body} ` },
        now,
      ),
    ).toBe(false);
    // Rejoué 10 minutes plus tard : refusé.
    expect(
      verifyBotSignature(
        'secret',
        { signature: sig, timestamp: String(ts), body },
        new Date(now.getTime() + 600_000),
      ),
    ).toBe(false);

    await enqueueBotEvent(db, 'match_soon', { matchId: 1 }, now, 'match_soon:1');
    await enqueueBotEvent(db, 'match_soon', { matchId: 1 }, now, 'match_soon:1');
    await enqueueBotEvent(db, 'season_started', { code: 'S1' }, now);
    // Sans adresse du bot : la file attend.
    expect(await deliverBotWebhooks(db, { url: undefined, secret: 'secret', now })).toBe('skipped');
    const received: { headers: Record<string, string>; body: string }[] = [];
    let fail = true;
    const fake = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      received.push(init);
      if (fail) {
        fail = false;
        return new Response('', { status: 500 });
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(
      await deliverBotWebhooks(db, { url: 'http://bot', secret: 'secret', now, fetch: fake }),
    ).toEqual({
      sent: 1,
      failed: 1,
    });
    for (const r of received) {
      expect(
        verifyBotSignature(
          'secret',
          {
            signature: r.headers['x-pixpedia-signature'],
            timestamp: r.headers['x-pixpedia-timestamp'],
            body: r.body,
          },
          now,
        ),
      ).toBe(true);
    }
    // L'échec est réessayé plus tard (1 minute), pas tout de suite.
    expect(
      await deliverBotWebhooks(db, { url: 'http://bot', secret: 'secret', now, fetch: fake }),
    ).toEqual({
      sent: 0,
      failed: 0,
    });
    const later = new Date(now.getTime() + 61_000);
    expect(
      await deliverBotWebhooks(db, {
        url: 'http://bot',
        secret: 'secret',
        now: later,
        fetch: fake,
      }),
    ).toEqual({ sent: 1, failed: 0 });
  });
});

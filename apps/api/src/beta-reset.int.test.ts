import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cards, createDb, createSettings, games, seasons, series, type Db } from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS } from '@pixpedia/shared';
import { buildApp } from './app';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Remise à zéro de la bêta (§26.13) : aperçu compte par compte, phrase de confirmation, une seule
 * fois ; collection et monnaies vidées, journal des monnaies ; compte, amis, Discord, clans et
 * cosmétiques de la S0 gardés ; maintenance remise comme avant.
 */
describe.skipIf(!url)('Remise à zéro de la bêta (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-11-16T08:00:00Z');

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
    });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  const register = async (name: string) =>
    (
      await app.inject({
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
      })
    ).json().user.id as number;

  it('aperçu, confirmation, remise à zéro unique, ce qui est gardé', async () => {
    await db.execute(sql`
      truncate users, seasons, series, games, cards, moderation_log, site_settings, clans,
        ui_themes restart identity cascade
    `);
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    await db.insert(games).values({ id: 1, name: 'Jeu', slug: 'jeu', status: 'eligible' });
    await db.insert(cards).values({
      id: 1,
      seriesId: s!.id,
      gameId: 1,
      number: 1,
      rarity: 'combo',
      scoreAtPrint: 0,
      atk: 50,
      def: 50,
      hp: 50,
      spd: 50,
      family: 'rpg',
    });
    const [s0, s1] = await db
      .insert(seasons)
      .values([
        {
          code: 'S0',
          number: 0,
          name: 'PRESS START',
          themeSlug: 'press-start',
          startsAt: new Date('2026-10-11T22:00:00Z'),
          playEndsAt: new Date('2026-11-08T23:00:00Z'),
          endsAt: new Date('2026-11-15T23:00:00Z'),
          status: 'ended',
        },
        {
          code: 'S1',
          number: 1,
          name: 'PRESS START',
          themeSlug: 'press-start-s1',
          startsAt: new Date('2026-11-16T23:00:00Z'),
          playEndsAt: new Date('2027-02-07T23:00:00Z'),
          endsAt: new Date('2027-02-14T23:00:00Z'),
          status: 'scheduled',
          requiresBetaReset: true,
        },
      ])
      .returning();
    await db.execute(sql`
      insert into ui_themes (slug, season_id, name) values ('press-start', ${s0!.id}, 'S0'), ('autre', null, 'Autre')
    `);

    const alice = await register('Alice');
    const bruno = await register('Bruno');
    const adminId = await register('Admin');
    await db.execute(sql`update users set role = 'admin' where id = ${adminId}`);
    const admin = await staffCookie(db, adminId);
    await db.execute(sql`
      update users set shards = 120, bound_shards = 30, packs_available = 3, pity_counter = 7 where id = ${alice}
    `);
    await db.execute(
      sql`insert into user_cards (user_id, card_id, quantity) values (${alice}, 1, 3)`,
    );
    await db.execute(sql`insert into wishlist (user_id, card_id) values (${alice}, 1)`);
    await db.execute(sql`
      insert into user_cosmetics (user_id, cosmetic_ref, kind, season_id) values
        (${alice}, 'S0:seasonCardHolo:1', 'seasonCardHolo', ${s0!.id}),
        (${alice}, 'achievement:frame', 'frame', null),
        (${alice}, 'shop:titre-pionnier', 'title', null)
    `);
    // Chantier B : argent réel, jamais remis à zéro (Octets, paiement, objet acheté).
    await db.execute(sql`update users set octets = 420 where id = ${alice}`);
    await db.execute(sql`
      insert into payments (user_id, bundle_code, cents, octets, status, withdrawal_waiver_at)
      values (${alice}, 'octets-520', 499, 520, 'paid', now())
    `);
    await db.execute(sql`
      insert into user_ui_themes (user_id, theme_slug) values (${alice}, 'press-start'), (${alice}, 'autre')
    `);
    await db.execute(sql`
      insert into friendships (user_low, user_high, status, requested_by) values (${alice}, ${bruno}, 'accepted', ${alice})
    `);
    await db.execute(sql`truncate discord_accounts cascade`);
    await db.execute(
      sql`insert into discord_accounts (discord_id, username) values ('42', 'alice')`,
    );
    await db.execute(sql`insert into discord_links (user_id, discord_id) values (${alice}, '42')`);
    await db.execute(sql`
      insert into site_settings (key, value) values ('maintenance', '{"enabled":false,"message":"avant"}')
    `);

    const path = `/admin/seasons/${s1!.code}/beta-reset`;
    const preview = (await app.inject({ url: path, headers: { cookie: admin } })).json();
    expect(preview).toMatchObject({ season: 'S1' });
    expect(preview.keepS0Cosmetics).toBe(true);
    expect(
      preview.accounts.find((a: { username: string }) => a.username === 'Alice'),
    ).toMatchObject({
      copies: 3,
      shards: 120,
      boundShards: 30,
    });
    // L'aperçu ne touche à rien.
    const { rows: still } = await db.execute(sql`select 1 from user_cards`);
    expect(still).toHaveLength(1);

    const post = (payload: object, code = s1!.code) =>
      app.inject({
        method: 'POST',
        url: `/admin/seasons/${code}/beta-reset`,
        headers: { cookie: admin },
        payload,
      });
    expect((await post({ confirm: 'oui' })).statusCode).toBe(400);
    expect((await post({ confirm: 'REMISE A ZERO' }, 'S0')).statusCode).toBe(409);
    const done = (await post({ confirm: 'REMISE A ZERO' })).json();
    expect(done).toMatchObject({ season: 'S1', applied: true, totals: { copies: 3 } });
    // Une seule fois.
    expect((await post({ confirm: 'REMISE A ZERO' })).json()).toMatchObject({
      error: 'beta_reset_unavailable',
    });

    const one = async (q: ReturnType<typeof sql>) => (await db.execute(q)).rows;
    expect(await one(sql`select 1 from user_cards`)).toHaveLength(0);
    expect(await one(sql`select 1 from wishlist`)).toHaveLength(0);
    expect(
      await one(
        sql`select shards, bound_shards, packs_available, pity_counter from users where id = ${alice}`,
      ),
    ).toEqual([{ shards: 0, bound_shards: 0, packs_available: 10, pity_counter: 0 }]);
    expect(
      await one(
        sql`select currency, delta from currency_ledger where user_id = ${alice} and reason = 'beta_reset' order by currency`,
      ),
    ).toEqual([
      { currency: 'bound_shards', delta: -30 },
      { currency: 'shards', delta: -120 },
    ]);
    // Gardé : cosmétiques et thème de la S0, amis, Discord, compte.
    expect(await one(sql`select octets from users where id = ${alice}`)).toEqual([{ octets: 420 }]);
    expect(await one(sql`select status from payments`)).toEqual([{ status: 'paid' }]);
    expect(await one(sql`select cosmetic_ref from user_cosmetics order by cosmetic_ref`)).toEqual([
      { cosmetic_ref: 'S0:seasonCardHolo:1' },
      { cosmetic_ref: 'shop:titre-pionnier' },
    ]);
    expect(await one(sql`select theme_slug from user_ui_themes`)).toEqual([
      { theme_slug: 'press-start' },
    ]);
    expect(await one(sql`select 1 from friendships`)).toHaveLength(1);
    expect(await one(sql`select 1 from discord_links`)).toHaveLength(1);
    expect(await one(sql`select username from users order by id`)).toHaveLength(3);
    // S1 débloquée, journal, maintenance revenue comme avant.
    expect(
      await one(sql`select beta_reset_at is not null as done from seasons where code = 'S1'`),
    ).toEqual([{ done: true }]);
    expect(
      await one(sql`select admin_id, target_id from moderation_log where action = 'beta_reset'`),
    ).toEqual([{ admin_id: adminId, target_id: 'S1' }]);
    expect(await one(sql`select value from site_settings where key = 'maintenance'`)).toEqual([
      { value: { enabled: false, message: 'avant' } },
    ]);
  });
});

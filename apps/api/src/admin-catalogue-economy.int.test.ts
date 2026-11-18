import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  games,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS, ECONOMY_DEFAULTS } from '@pixpedia/shared';
import { runAdminRequests } from '../../worker/src/admin-requests';
import { buildApp } from './app';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Catalogue, économie et duel dans le dashboard : fusion et rareté minimale journalisées,
 * réglages versionnés (avant / après), simulations exécutées par le worker, statistiques de duel.
 */
describe.skipIf(!url)('Dashboard admin : catalogue, économie, duel (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-10-20T08:00:00Z');
  let admin = '';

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
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate users, moderation_log, economy_config, economy_config_history, admin_job_requests, duels, rarity_overrides, cards, series, games, seasons restart identity cascade`,
    );
    const res = await app.inject({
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
    const id = res.json().user.id as number;
    await db.execute(sql`update users set role = 'admin' where id = ${id}`);
    admin = await staffCookie(db, id);
  });

  const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) =>
    app.inject({ method, url: path, headers: { cookie: admin }, ...(payload ? { payload } : {}) });

  it('catalogue : recherche, carte à part, rareté minimale, import demandé', async () => {
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    await db.insert(games).values({
      id: 7,
      name: 'Zelda Remake',
      slug: 'zelda-remake',
      status: 'eligible',
      isKnown: true,
    });
    await db.insert(cards).values({
      id: 7,
      seriesId: s!.id,
      gameId: 7,
      number: 7,
      rarity: 'combo',
      scoreAtPrint: 0,
      atk: 50,
      def: 50,
      hp: 50,
      spd: 50,
      family: 'rpg',
    });
    const found = (await call('GET', '/admin/catalogue/games?q=zelda')).json();
    expect(found.games).toMatchObject([
      { id: 7, rarity: 'combo', is_known: true, merge_override: false },
    ]);
    expect(
      (
        await call('PUT', '/admin/catalogue/games/7/merge', {
          separate: true,
          reason: 'remake très différent',
        })
      ).json(),
    ).toEqual({
      ok: true,
      effect: 'next_series',
    });
    await call('PUT', '/admin/catalogue/games/7/rarity', {
      minRarity: 'boss',
      reason: 'jeu culte',
    });
    const after = (await call('GET', '/admin/catalogue/games?id=7')).json().games[0];
    expect(after).toMatchObject({ merge_override: true, min_rarity: 'boss' });
    const { rows } = await db.execute<{ action: string }>(
      sql`select action from moderation_log where action like 'catalogue_%' order by id`,
    );
    expect(rows.map((r) => r.action)).toEqual(['catalogue_merge', 'catalogue_rarity']);
    await call('POST', '/admin/catalogue/import');
    expect((await call('GET', '/admin/catalogue/imports')).json().requests).toMatchObject([
      { kind: 'job', params: { name: 'igdb-sync' }, status: 'pending' },
    ]);
  });

  it('économie : réglage global versionné, valeur invalide refusée, simulation par le worker', async () => {
    const cap = { ...ECONOMY_DEFAULTS.linkedAccounts, maxAccounts: 4 };
    expect(
      (await call('PUT', '/admin/economy/linkedAccounts', { season: null, value: cap })).statusCode,
    ).toBe(400);
    expect(
      (
        await call('PUT', '/admin/economy/linkedAccounts', {
          season: null,
          value: { maxAccounts: -1 },
          reason: 'test',
        })
      ).json(),
    ).toMatchObject({ error: 'invalid_economy_value' });
    await call('PUT', '/admin/economy/linkedAccounts', {
      season: null,
      value: cap,
      reason: 'bêta : 4 comptes',
    });
    expect((await settings.economy(null)).linkedAccounts.maxAccounts).toBe(4);
    await call('PUT', '/admin/economy/linkedAccounts', {
      season: null,
      value: null,
      reason: 'retour au défaut',
    });
    const history = (await call('GET', '/admin/economy/history?key=linkedAccounts')).json().history;
    expect(history).toMatchObject([
      { before: cap, after: null, reason: 'retour au défaut' },
      { before: null, after: cap, reason: 'bêta : 4 comptes', by: 'Admin' },
    ]);

    expect(
      (
        await call('POST', '/admin/economy/simulate', {
          players: 50,
          config: { 'recycle.weeklyCap': 'beaucoup' },
        })
      ).statusCode,
    ).toBe(400);
    await call('POST', '/admin/economy/simulate', { players: 50, days: 91 });
    const seen: string[][] = [];
    const r = await runAdminRequests(db, {
      wait: true,
      run: async (args) => {
        seen.push(args);
        return { ok: true, output: 'Profil régulier : 1 234 éclats à J91' };
      },
    });
    expect(r).toMatchObject({ started: true });
    expect(seen[0]).toEqual([
      'apps/worker/src/sim-economy-cli.ts',
      '--players',
      '50',
      '--days',
      '91',
    ]);
    const sims = (await call('GET', '/admin/economy/simulations')).json().requests;
    expect(sims).toMatchObject([
      { status: 'done', output: 'Profil régulier : 1 234 éclats à J91', by: 'Admin' },
    ]);
  });

  it('taux de drop : observé contre attendu depuis pack_draw_log, équipe exclue, règles à part', async () => {
    await db.execute(sql`truncate pack_types restart identity cascade`);
    const [type] = (
      await db.execute<{ id: number }>(sql`
        insert into pack_types (code, name, odds) values ('standard', 'Pack', '[]'::jsonb) returning id`)
    ).rows;
    const player = (
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          username: 'Lea',
          email: 'lea@test.fr',
          password: 'mot-de-passe-solide',
          countryCode: 'FR',
          ageConfirmed: true,
          termsAccepted: true,
        },
      })
    ).json().user.id as number;
    const admin = (
      await db.execute<{ id: number }>(sql`select id from users where username = 'Admin'`)
    ).rows[0]!.id;
    const expected = JSON.stringify({
      starter: 2.75,
      bonus: 1.4,
      combo: 0.6,
      boss: 0.2,
      final: 0.045,
      hof: 0.005,
    });
    const log = async (userId: number, result: string[], rule: string | null = null) => {
      const [o] = (
        await db.execute<{ id: number }>(sql`
          insert into pack_openings (user_id, pack_type_id, idempotency_key, cards)
          values (${userId}, ${type!.id}, gen_random_uuid(), '[]'::jsonb) returning id`)
      ).rows;
      await db.execute(sql`
        insert into pack_draw_log (opening_id, user_id, pack_type_id, category, odds, odds_version, result, expected, rule, created_at)
        values (${o!.id}, ${userId}, ${type!.id}, 'classique', '[]'::jsonb, 'v1', ${JSON.stringify(result)}::jsonb,
                ${expected}::jsonb, ${rule}, ${now.toISOString()}::timestamptz)`);
    };
    await log(player, ['starter', 'starter', 'starter', 'bonus', 'combo']);
    await log(player, ['starter', 'starter', 'bonus', 'bonus', 'boss']);
    await log(
      player,
      ['starter', 'bonus', 'combo', 'boss', 'hof'],
      'premier pack (franchise favorite)',
    );
    await log(admin, ['hof', 'hof', 'hof', 'hof', 'hof']);
    const res = await call('GET', '/admin/economy/drop-rates?days=7');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.rows).toHaveLength(1);
    const row = body.rows[0];
    // Équipe exclue, ouverture à règle comptée à part.
    expect(row).toMatchObject({
      category: 'classique',
      packs: 2,
      ruled: 1,
      versions: 1,
      cards: 10,
      alert: false,
    });
    const starter = row.rarities.find((r: { rarity: string }) => r.rarity === 'starter');
    expect(starter.observed).toBe(5);
    expect(starter.expected).toBeCloseTo(5.5, 9);
    expect(starter.gapPoints).toBeCloseTo(-5, 9);
    // Avec l'équipe : le pack de l'admin compte.
    const all = (await call('GET', '/admin/economy/drop-rates?days=7&staff=1')).json();
    expect(all.rows[0].packs).toBe(3);
    // Un joueur n'y a pas accès.
    const anon = await app.inject({ method: 'GET', url: '/admin/economy/drop-rates' });
    expect(anon.statusCode).toBe(401);
  });

  it('duel : taux de victoire par famille et par coût, durée', async () => {
    const card = (id: number, family: string, cost: number) => ({
      cardId: id,
      rarity: 'combo',
      family,
      atk: 50,
      def: 50,
      hp: 50,
      spd: 50,
      cost,
    });
    const { rows: u } = await db.execute<{ id: number }>(sql`select id from users limit 1`);
    for (let i = 0; i < 3; i++) {
      await db.execute(sql`
        insert into duels (mode, status, p0, bot, decks, state, winner, created_at, ended_at)
        values ('bot', 'over', ${u[0]!.id}, 'normal',
          ${JSON.stringify([[card(1, 'action', 2)], [card(2, 'rpg', 3)]])}::jsonb, '{}'::jsonb, 0,
          ${new Date(now.getTime() - 3_600_000)}, ${new Date(now.getTime() - 3_600_000 + 180_000)})
      `);
    }
    const stats = (await call('GET', '/admin/duel/stats?days=7')).json();
    expect(stats.totals).toMatchObject({ games: 3, draws: 0, avg_seconds: 180 });
    expect(stats.families).toEqual([
      { family: 'action', played: 3, won: 3 },
      { family: 'rpg', played: 3, won: 0 },
    ]);
    expect(stats.costs).toEqual([
      { cost: 2, played: 3, won: 3 },
      { cost: 3, played: 3, won: 0 },
    ]);
  });
});

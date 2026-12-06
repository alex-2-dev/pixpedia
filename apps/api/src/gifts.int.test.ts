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
import { DEFAULT_RARITY_PARAMS, ECONOMY_DEFAULTS, FAMILY_KEYS, RARITY_KEYS } from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';

const url = process.env.TEST_DATABASE_URL;

/**
 * Dons de cartes (`FEATURE_GIFTS`, 06/12) : doublons libres seulement, reçus tout de suite,
 * limite du jour (envoyés ou reçus), pseudo retapé pour un Boss ou plus, jamais entre comptes
 * liés, profils fermés et blocages refusés.
 */
describe.skipIf(!url)('Dons de cartes (intégration, FEATURE_GIFTS)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');
  const ids: number[] = [];

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, seasons, events, draw_pool, draw_pool_counts, pack_types, cards, series, games, feature_flags, economy_config restart identity cascade`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    for (const [ri, rarity] of RARITY_KEYS.entries()) {
      for (let n = 1; n <= 5; n++) {
        const id = ri * 100 + n;
        ids.push(id);
        await db.insert(games).values({
          id,
          name: `${rarity} ${n}`,
          slug: `jeu-${id}`,
          isKnown: true,
          status: 'eligible',
        });
        await db.insert(cards).values({
          id,
          seriesId: s!.id,
          gameId: id,
          number: id,
          rarity,
          scoreAtPrint: 0,
          atk: 50,
          def: 50,
          hp: 50,
          spd: 50,
          family: FAMILY_KEYS[n % 6]!,
        });
      }
    }
    settings = createSettings(db, 0);
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
      dropsPollMs: 100,
    });
  });

  afterAll(async () => {
    await settleAchievements();
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await settleAchievements();
    await db.execute(
      sql`truncate users, feature_flags, economy_config, discord_accounts restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_TRADES', true), ('FEATURE_GIFTS', true)`,
    );
    now = new Date('2026-10-20T08:00:00Z');
  });

  /** Joueur inscrit il y a 30 jours ; `cards` : [carte, quantité, options] par ligne. */
  async function player(
    name: string,
    cards: [number, number, { isBound?: boolean; finish?: string }?][] = [],
    ageDays = 30,
  ) {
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
    await db.execute(
      sql`update users set created_at = ${new Date(now.getTime() - ageDays * 86_400_000)} where id = ${id}`,
    );
    for (const [cardId, quantity, opts] of cards) {
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, quantity)
        values (${id}, ${cardId}, ${opts?.finish ?? 'normal'}, ${opts?.isBound ?? false}, ${quantity})
      `);
    }
    return { cookie: `${c.name}=${c.value}`, id, name };
  }
  const call = (
    cookie: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url: path,
      headers: { cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const copyOf = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return Number(rows[0]!.id);
  };
  const qty = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ n: number }>(
      sql`select coalesce(sum(quantity), 0)::int as n from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return rows[0]!.n;
  };
  // Cartes : rareté × 100 + n (Starter 1-5, Combo 201-205, Boss 301-305).
  const [starter, starter2, combo, boss] = [1, 2, 201, 301];

  it('offre des doublons libres, reçus tout de suite, avec notification et historique', async () => {
    const a = await player('alice', [
      [starter, 3],
      [combo, 2],
    ]);
    const b = await player('bruno');
    const res = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give: [await copyOf(a.id, starter), await copyOf(a.id, starter), await copyOf(a.id, combo)],
    });
    expect(res.statusCode).toBe(201);
    expect(await qty(a.id, starter)).toBe(1);
    expect(await qty(a.id, combo)).toBe(1);
    expect(await qty(b.id, starter)).toBe(2);
    expect(await qty(b.id, combo)).toBe(1);
    const { rows } = await db.execute<{ kind: string }>(
      sql`select kind from notifications where user_id = ${b.id}`,
    );
    expect(rows.map((r) => r.kind)).toContain('gift_received');
    const list = (await call(b.cookie, 'GET', '/gifts')).json();
    expect(list.today).toBe(1);
    expect(list.gifts[0]).toMatchObject({ from: 'alice', to: 'bruno', outgoing: false });
    expect(list.gifts[0].cards).toHaveLength(3);
    // La carte reçue est libre : Bruno peut la garder pour l'échange.
    const { rows: bound } = await db.execute<{ is_bound: boolean }>(
      sql`select is_bound from user_cards where user_id = ${b.id} and card_id = ${starter}`,
    );
    expect(bound[0]!.is_bound).toBe(false);
  });

  it('refuse le dernier exemplaire, une carte liée, et trop de cartes', async () => {
    const a = await player('alice', [
      [starter, 1],
      [starter2, 2, { isBound: true }],
      [combo, 9],
    ]);
    await player('bruno');
    for (const give of [[await copyOf(a.id, starter)], [await copyOf(a.id, starter2)]]) {
      const res = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('gift_copy_unavailable');
    }
    const c = await copyOf(a.id, combo);
    const res = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give: [c, c, c, c] });
    expect(res.json().error).toBe('gift_too_many');
  });

  it('jamais entre comptes liés, ni vers un profil fermé ou un joueur qui m’a bloqué', async () => {
    const a = await player('alice', [[starter, 5]]);
    const b = await player('bruno');
    const c = await player('carla');
    const d = await player('dan');
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('9', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('9', ${a.id}, true), ('9', ${b.id}, false)
    `);
    await db.execute(sql`insert into user_profiles (user_id, privacy) values (${c.id}, 'private')`);
    await db.execute(sql`insert into user_blocks (blocker, blocked) values (${d.id}, ${a.id})`);
    const give = [await copyOf(a.id, starter)];
    const linked = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
    expect(linked.json().error).toBe('gift_linked');
    for (const to of ['carla', 'dan']) {
      expect((await call(a.cookie, 'POST', '/gifts', { to, give })).statusCode).toBe(404);
    }
    expect(await qty(a.id, starter)).toBe(5);
  });

  it('compte trop récent refusé, limite du jour envoyés ou reçus', async () => {
    const a = await player('alice', [[starter, 20]]);
    const b = await player('bruno');
    await player('neo', [], 0);
    const give = [await copyOf(a.id, starter)];
    expect((await call(a.cookie, 'POST', '/gifts', { to: 'neo', give })).json().error).toBe(
      'trade_account_too_new',
    );
    const limit = ECONOMY_DEFAULTS.trades.dailyLimit;
    for (let i = 0; i < limit; i++) {
      expect((await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give })).statusCode).toBe(201);
    }
    const over = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
    expect(over.json().error).toBe('gift_daily_limit');
    // Le lendemain, c'est reparti.
    now = new Date(now.getTime() + 86_400_000);
    expect((await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give })).statusCode).toBe(201);
    expect(await qty(b.id, starter)).toBe(limit + 1);
  });

  it('Boss ou plus : pseudo retapé, après un délai', async () => {
    const a = await player('alice', [[boss, 2]]);
    const b = await player('bruno');
    const give = [await copyOf(a.id, boss)];
    const first = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
    expect(first.statusCode).toBe(428);
    const { confirm, partner } = first.json();
    expect(partner).toBe('bruno');
    now = new Date(now.getTime() + 5_000);
    const wrong = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give,
      confirm,
      username: 'brun',
    });
    expect(wrong.json().error).toBe('gift_confirm_username');
    const ok = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give,
      confirm,
      username: 'Bruno',
    });
    expect(ok.statusCode).toBe(201);
    expect(await qty(b.id, boss)).toBe(1);
  });

  it('fermé sans FEATURE_GIFTS', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_GIFTS'`);
    const a = await player('alice', [[starter, 2]]);
    await player('bruno');
    const res = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give: [await copyOf(a.id, starter)],
    });
    expect(res.statusCode).toBe(404);
  });
});

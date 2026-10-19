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
import { DEFAULT_RARITY_PARAMS, FAMILY_KEYS, RARITY_KEYS } from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';

const url = process.env.TEST_DATABASE_URL;

/**
 * Marché en coins (`FEATURE_MARKET`, §17.5) : séquestre, achat en un bloc, taxe, prix plancher,
 * retrait, expiration, garde-fous, lot fermé sauf pour les admins. Cartes : 5 par rareté.
 */
describe.skipIf(!url)('Marché (intégration, FEATURE_MARKET)', () => {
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
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_MARKET', true)`,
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

  /** Ligne d'exemplaires d'un joueur pour une carte (et une finition). */
  const copyOf = async (userId: number, cardId: number, finish = 'normal') => {
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from user_cards where user_id = ${userId} and card_id = ${cardId} and finish = ${finish}`,
    );
    return Number(rows[0]!.id);
  };
  const qty = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ n: number }>(
      sql`select coalesce(sum(quantity), 0)::int as n from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return rows[0]!.n;
  };

  const coins = async (userId: number) => {
    const { rows } = await db.execute<{ coins: number }>(
      sql`select coins from users where id = ${userId}`,
    );
    return rows[0]!.coins;
  };
  const giveCoins = (userId: number, n: number) =>
    db.execute(sql`update users set coins = ${n} where id = ${userId}`);

  it('lot fermé : 404 pour les joueurs, ouvert aux admins', async () => {
    const a = await player('Alice');
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_MARKET'`);
    expect((await call(a.cookie, 'GET', '/market')).statusCode).toBe(404);
    await db.execute(sql`update users set role = 'admin' where id = ${a.id}`);
    expect((await call(a.cookie, 'GET', '/market')).statusCode).toBe(200);
  });

  it('vente puis achat : séquestre, coins moins la taxe, notification', async () => {
    const a = await player('Alice', [[401, 3]]); // Boss final : plancher 150
    const b = await player('Bruno');
    await giveCoins(b.id, 1000);
    const copy = await copyOf(a.id, 401);
    const res = await call(a.cookie, 'POST', '/market/listings', { copyId: copy, price: 400 });
    expect(res.statusCode).toBe(201);
    expect(res.json().fee).toBe(32);
    const id = res.json().id;
    // L'exemplaire quitte la collection pendant la vente.
    expect(await qty(a.id, 401)).toBe(2);
    const list = (await call(b.cookie, 'GET', '/market?search=final')).json();
    expect(list.listings).toMatchObject([
      { listingId: id, cardId: 401, price: 400, seller: 'Alice' },
    ]);
    expect((await call(a.cookie, 'POST', `/market/listings/${id}/buy`)).json().error).toBe(
      'market_own_listing',
    );
    expect((await call(b.cookie, 'POST', `/market/listings/${id}/buy`)).json()).toEqual({
      coins: 600,
    });
    expect([await coins(a.id), await coins(b.id), await qty(b.id, 401)]).toEqual([368, 600, 1]);
    expect((await call(b.cookie, 'POST', `/market/listings/${id}/buy`)).statusCode).toBe(404);
    const notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items.find((n: { kind: string }) => n.kind === 'market_sold').payload).toEqual({
      card: 'final 1',
      coins: 368,
    });
    // Historique des prix et circulation sur la fiche.
    const card = (await call(b.cookie, 'GET', '/market/card/401')).json();
    expect(card).toMatchObject({ listed: 0, circulation: 3, sales: [{ price: 400 }] });
    // La carte achetée est libre : Bruno pourra la revendre (s'il en a un doublon).
    const { rows } = await db.execute<{ is_bound: boolean }>(
      sql`select is_bound from user_cards where user_id = ${b.id} and card_id = 401`,
    );
    expect(rows[0]!.is_bound).toBe(false);
  });

  it('comptes liés : pas de vente entre eux', async () => {
    const a = await player('Alice', [[401, 3]]);
    const b = await player('Bruno');
    await giveCoins(b.id, 1000);
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('9', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('9', ${a.id}, true), ('9', ${b.id}, false)
    `);
    const res = await call(a.cookie, 'POST', '/market/listings', {
      copyId: await copyOf(a.id, 401),
      price: 400,
    });
    const buy = await call(b.cookie, 'POST', `/market/listings/${res.json().id}/buy`);
    expect(buy.json().error).toBe('linked_market');
  });

  it('refus : coins insuffisants, dernier exemplaire, carte liée, prix plancher, compte récent', async () => {
    const a = await player('Alice', [
      [1, 2],
      [2, 2, { isBound: true }],
      [3, 1],
      [501, 2],
    ]);
    const b = await player('Bruno');
    await giveCoins(b.id, 5);
    const post = (copyId: number, price: number) =>
      call(a.cookie, 'POST', '/market/listings', { copyId, price });
    expect((await post(await copyOf(a.id, 3), 10)).json().error).toBe('market_copy_unavailable');
    expect((await post(await copyOf(a.id, 2), 10)).json().error).toBe('market_copy_unavailable');
    const low = (await post(await copyOf(a.id, 501), 100)).json();
    expect(low.error).toBe('market_price');
    const id = (await post(await copyOf(a.id, 1), 10)).json().id;
    expect((await call(b.cookie, 'POST', `/market/listings/${id}/buy`)).json().error).toBe(
      'not_enough_coins',
    );
    expect([await coins(b.id), await qty(b.id, 1)]).toEqual([5, 0]);
    const young = await player('Jeune', [[4, 2]], 3);
    expect(
      (
        await call(young.cookie, 'POST', '/market/listings', {
          copyId: await copyOf(young.id, 4),
          price: 10,
        })
      ).json().error,
    ).toBe('market_account_too_new');
  });

  it('retrait et expiration : l’exemplaire revient au vendeur', async () => {
    const a = await player('Alice', [[1, 3]]);
    const copy = await copyOf(a.id, 1);
    const id1 = (
      await call(a.cookie, 'POST', '/market/listings', { copyId: copy, price: 10 })
    ).json().id;
    const id2 = (
      await call(a.cookie, 'POST', '/market/listings', { copyId: copy, price: 12 })
    ).json().id;
    expect(await qty(a.id, 1)).toBe(1);
    // Plus de doublon libre : le dernier exemplaire reste.
    expect(
      (await call(a.cookie, 'POST', '/market/listings', { copyId: copy, price: 10 })).json().error,
    ).toBe('market_copy_unavailable');
    await call(a.cookie, 'DELETE', `/market/listings/${id1}`);
    expect(await qty(a.id, 1)).toBe(2);
    now = new Date(now.getTime() + 8 * 86_400_000);
    const mine = (await call(a.cookie, 'GET', '/market/mine')).json();
    expect(await qty(a.id, 1)).toBe(3);
    const status = (id: number) =>
      mine.history.find((l: { listingId: number }) => l.listingId === id).status;
    expect([status(id1), status(id2)]).toEqual(['cancelled', 'expired']);
  });

  it('deux achats en même temps : un seul passe', async () => {
    const a = await player('Alice', [[1, 2]]);
    const b = await player('Bruno');
    const c = await player('Chloe');
    await giveCoins(b.id, 100);
    await giveCoins(c.id, 100);
    const id = (
      await call(a.cookie, 'POST', '/market/listings', { copyId: await copyOf(a.id, 1), price: 10 })
    ).json().id;
    const res = await Promise.all([
      call(b.cookie, 'POST', `/market/listings/${id}/buy`),
      call(c.cookie, 'POST', `/market/listings/${id}/buy`),
    ]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    expect((await coins(b.id)) + (await coins(c.id))).toBe(190);
    expect(await coins(a.id)).toBe(9);
  });

  it('achat de coins en mode test : admins seulement, gratuit, au journal', async () => {
    const a = await player('Alice');
    expect((await call(a.cookie, 'GET', '/coins/offers')).json().testMode).toBe(false);
    expect((await call(a.cookie, 'POST', '/coins/buy', { offerId: 'petit' })).statusCode).toBe(403);
    await db.execute(sql`update users set role = 'admin' where id = ${a.id}`);
    // Journal propre : il n'est pas vidé avec les comptes (numéros réutilisés d'un test à l'autre).
    await db.execute(sql`delete from moderation_log`);
    expect((await call(a.cookie, 'POST', '/coins/buy', { offerId: 'moyen' })).json()).toEqual({
      coins: 1200,
      credited: 1200,
    });
    expect((await call(a.cookie, 'POST', '/coins/buy', { offerId: 'inconnue' })).statusCode).toBe(
      404,
    );
    const { rows } = await db.execute<{ action: string }>(
      sql`select action from moderation_log where admin_id = ${a.id}`,
    );
    expect(rows.map((r) => r.action)).toEqual(['coins_test_purchase']);
  });
});

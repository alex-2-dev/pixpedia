import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  drawPool,
  drawPoolCounts,
  games,
  packTypes,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS, RARITY_KEYS, perCardSlots, type Rarity } from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';

const url = process.env.TEST_DATABASE_URL;

/**
 * Économie (lot 2, `FEATURE_ECONOMY` ouvert) : barème et plafond du recyclage, boutique
 * limitée, éclats de départ et de connexion, forge, missions, 7 premiers jours.
 * Un jeu par rareté et par numéro : carte `rarityIndex * 10 + n`.
 */
describe.skipIf(!url)('Économie (intégration, FEATURE_ECONOMY)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  // Lundi 12 octobre 2026, 10 h à Paris.
  let now = new Date('2026-10-12T08:00:00Z');
  let counter = 0;
  const rng = (max: number) => (max === 10_000 ? 0 : counter++ % max);
  const cardOf = (rarity: Rarity, n = 1) => RARITY_KEYS.indexOf(rarity) * 10 + n;

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, events, draw_pool, draw_pool_counts, pack_types, cards, series, games, feature_flags, economy_config restart identity cascade`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    const [type] = await db
      .insert(packTypes)
      .values({ code: 'standard', name: 'Pack standard', odds: perCardSlots({ starter: 100 }) })
      .returning();
    for (const rarity of RARITY_KEYS) {
      for (let n = 1; n <= 6; n++) {
        const id = cardOf(rarity, n);
        await db.insert(games).values({ id, name: `${rarity} ${n}`, slug: `jeu-${id}` });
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
          family: 'action',
        });
        await db.insert(drawPool).values({ packTypeId: type!.id, rarity, idx: n, cardId: id });
      }
      await db.insert(drawPoolCounts).values({ packTypeId: type!.id, rarity, n: 6 });
    }
    settings = createSettings(db, 0);
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      randomInt: rng,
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
    await db.execute(sql`truncate users, feature_flags restart identity cascade`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_ECONOMY', true), ('FEATURE_FORGE_ANY', true), ('FEATURE_FAVORITE_BOOST', true), ('FEATURE_PIXEL_SEASON_PACKS', true), ('FEATURE_SHOP_MULTI', true), ('FEATURE_PACK_NOTICES', true), ('FEATURE_LOGIN_STREAK', true)`,
    );
    now = new Date('2026-10-12T08:00:00Z');
    counter = 0;
  });

  async function register(name = 'Joueur'): Promise<{ cookie: string; id: number }> {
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
    const cookie = res.cookies.find((c) => c.name === 'pixpedia_session')!;
    return { cookie: `${cookie.name}=${cookie.value}`, id: res.json().user.id };
  }

  async function give(userId: number, cardId: number, quantity: number, isBound = false) {
    await db.execute(sql`
      insert into user_cards (user_id, card_id, quantity, is_bound) values (${userId}, ${cardId}, ${quantity}, ${isBound})
    `);
  }

  const shards = async (userId: number) =>
    (await db.execute<{ shards: number }>(sql`select shards from users where id = ${userId}`))
      .rows[0]!.shards;

  describe('recyclage', () => {
    it('action groupée sur beaucoup de lignes : plafond partagé, rien perdu ni dupliqué', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 0 where id = ${id}`);
      // 18 cartes Starter, Bonus et Combo à 70 exemplaires : 2 070 éclats possibles pour 1 200.
      for (const rarity of ['starter', 'bonus', 'combo'] as const)
        for (let n = 1; n <= 6; n++) await give(id, cardOf(rarity, n), 70);
      const total = async () =>
        (
          await db.execute<{ n: number; min: number }>(
            sql`select sum(quantity)::int n, min(quantity)::int min from user_cards where user_id = ${id}`,
          )
        ).rows[0]!;
      const bulk = () =>
        app.inject({
          method: 'POST',
          url: '/cards/recycle-duplicates',
          headers: { cookie },
          payload: { idempotencyKey: randomUUID() },
        });

      const res = await bulk();
      expect(res.statusCode).toBe(200);
      // Les Combo (3 éclats) d'abord : 400 copies = 1 200, le plafond.
      expect(res.json()).toMatchObject({
        copies: 400,
        shardsGained: 1200,
        capped: true,
        weekly: { earned: 1200, cap: 1200 },
      });
      expect(await total()).toEqual({ n: 18 * 70 - 400, min: 1 });
      expect(await shards(id)).toBe(1200);
      const ledger = await db.execute<{ s: number; rows: number }>(sql`
        select sum(delta)::int s, count(*)::int rows from currency_ledger
        where user_id = ${id} and reason = 'recycle'
      `);
      expect(ledger.rows[0]).toEqual({ s: 1200, rows: 6 });

      // Plafond atteint : refus clair, rien ne bouge.
      const again = await bulk();
      expect(again.statusCode).toBe(409);
      expect(again.json().error).toBe('recycle_cap_reached');
      expect(await total()).toEqual({ n: 18 * 70 - 400, min: 1 });
      expect(await shards(id)).toBe(1200);
    });

    it('nouveau barème et plafond de 1 200 par semaine, doublons gardés au-delà', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 0 where id = ${id}`);
      // 15 Hall of Fame : 14 doublons à 100 éclats, seuls 12 passent sous le plafond.
      await give(id, cardOf('hof'), 15);
      const res = await app.inject({
        method: 'POST',
        url: '/cards/recycle',
        headers: { cookie },
        payload: {
          cardId: cardOf('hof'),
          finish: 'normal',
          quantity: 14,
          idempotencyKey: randomUUID(),
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        copies: 12,
        shardsGained: 1200,
        capped: true,
        weekly: { earned: 1200, cap: 1200 },
      });
      const again = await app.inject({
        method: 'POST',
        url: '/cards/recycle',
        headers: { cookie },
        payload: {
          cardId: cardOf('hof'),
          finish: 'normal',
          quantity: 1,
          idempotencyKey: randomUUID(),
        },
      });
      expect(again.statusCode).toBe(409);
      expect(again.json().error).toBe('recycle_cap_reached');
      const dupes = await app.inject({ url: '/collection/duplicates', headers: { cookie } });
      expect(dupes.json()).toMatchObject({ copies: 2, weekly: { earned: 1200, cap: 1200 } });

      // Lundi suivant, 0 h 30 à Paris : nouvelle semaine.
      now = new Date('2026-10-18T22:30:00Z');
      const next = await app.inject({
        method: 'POST',
        url: '/cards/recycle',
        headers: { cookie },
        payload: {
          cardId: cardOf('hof'),
          finish: 'normal',
          quantity: 2,
          idempotencyKey: randomUUID(),
        },
      });
      expect(next.json()).toMatchObject({ copies: 2, shardsGained: 200, capped: false });
    });

    it('l’action groupée recycle d’abord les doublons qui rapportent le plus', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 0 where id = ${id}`);
      await give(id, cardOf('starter'), 50);
      await give(id, cardOf('hof'), 14);
      const res = await app.inject({
        method: 'POST',
        url: '/cards/recycle-duplicates',
        headers: { cookie },
        payload: { idempotencyKey: randomUUID() },
      });
      // 12 Hall of Fame (1 200) d'abord : plus de place pour les Starter.
      expect(res.json()).toMatchObject({ shardsGained: 1200, copies: 12, capped: true });
    });

    it('économie coupée : ancien barème, sans plafond', async () => {
      await db.execute(sql`update feature_flags set enabled = false`);
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 0 where id = ${id}`);
      await give(id, cardOf('hof'), 10);
      const res = await app.inject({
        method: 'POST',
        url: '/cards/recycle',
        headers: { cookie },
        payload: {
          cardId: cardOf('hof'),
          finish: 'normal',
          quantity: 9,
          idempotencyKey: randomUUID(),
        },
      });
      expect(res.json()).toMatchObject({ copies: 9, shardsGained: 4500, capped: false });
    });
  });

  describe('éclats de départ, connexion et boutique', () => {
    const me = async (cookie: string) =>
      (await app.inject({ url: '/me', headers: { cookie } })).json<{
        shards: number;
        dailyReward: number | null;
        economy: { shop: { packs: number; limit: number } } | null;
      }>();

    it('300 éclats à l’inscription, puis la connexion : 30 la 1re semaine, 15 ensuite, une fois par jour', async () => {
      const { cookie, id } = await register();
      expect(await shards(id)).toBe(300);
      expect((await me(cookie)).dailyReward).toBe(30);
      expect((await me(cookie)).dailyReward).toBeNull();
      expect(await shards(id)).toBe(330);
      // Lendemain, 0 h 05 à Paris.
      now = new Date('2026-10-12T22:05:00Z');
      expect((await me(cookie)).dailyReward).toBe(30);
      // 8e jour du compte.
      now = new Date('2026-10-19T10:00:00Z');
      expect((await me(cookie)).dailyReward).toBe(15);
      const ledger = await db.execute<{ reason: string; n: number }>(sql`
        select reason, count(*)::int as n from currency_ledger where user_id = ${id} group by reason order by reason
      `);
      expect(ledger.rows).toEqual([
        { reason: 'daily_login', n: 3 },
        { reason: 'signup', n: 1 },
      ]);
    });

    it('économie coupée : ni éclats de départ, ni connexion', async () => {
      await db.execute(sql`update feature_flags set enabled = false`);
      const { cookie, id } = await register();
      expect(await shards(id)).toBe(0);
      expect((await me(cookie)).dailyReward).toBeNull();
      expect((await me(cookie)).economy).toBeNull();
    });

    it('boutique : 10 packs payés en éclats par semaine au plus', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 10000, packs_available = 0 where id = ${id}`);
      const buy = () =>
        app.inject({
          method: 'POST',
          url: '/packs/open',
          headers: { cookie },
          payload: { packTypeId: 1, idempotencyKey: randomUUID(), useShards: true },
        });
      for (let i = 0; i < 10; i++) expect((await buy()).statusCode).toBe(200);
      const refused = await buy();
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toBe('shop_weekly_limit');
      expect((await me(cookie)).economy!.shop).toEqual({ packs: 10, limit: 10 });
      // Le refus n'a coûté aucun éclat : 10 achats seulement au journal.
      const { rows } = await db.execute<{ n: number; total: number }>(sql`
        select count(*)::int as n, sum(delta)::int as total from currency_ledger
        where user_id = ${id} and reason = 'pack_purchase'
      `);
      expect(rows[0]).toEqual({ n: 10, total: -500 });
      now = new Date('2026-10-19T10:00:00Z');
      expect((await buy()).statusCode).toBe(200);
    });
  });

  describe('forge et liste de souhaits', () => {
    const forge = (cookie: string, cardId: number, key = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: `/forge/${cardId}`,
        headers: { cookie },
        payload: { idempotencyKey: key },
      });

    it('fabrique une carte découverte : liée, jamais recyclable, éclats débités une seule fois', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 1000 where id = ${id}`);
      // Retour #17 : jamais tirée = fabricable aussi, au double (1 200 > 1 000 éclats).
      const fresh = await app.inject({ url: `/forge/${cardOf('boss')}`, headers: { cookie } });
      expect(fresh.json()).toMatchObject({
        cost: 1200,
        baseCost: 600,
        discovered: false,
        allowed: false,
        reason: 'not_enough_shards',
      });
      expect((await forge(cookie, cardOf('boss'))).json().error).toBe('forge_not_enough_shards');

      await give(id, cardOf('boss'), 1);
      const status = await app.inject({ url: `/forge/${cardOf('boss')}`, headers: { cookie } });
      expect(status.json()).toMatchObject({
        cost: 600,
        discovered: true,
        allowed: true,
        limit: null,
      });
      const key = randomUUID();
      expect((await forge(cookie, cardOf('boss'), key)).json()).toMatchObject({
        cost: 600,
        shards: 400,
        replayed: false,
      });
      // Double clic : même résultat, rien de plus.
      expect((await forge(cookie, cardOf('boss'), key)).json()).toMatchObject({ replayed: true });
      expect(await shards(id)).toBe(400);
      const rows = await db.execute<{ quantity: number; is_bound: boolean; forged: boolean }>(sql`
        select quantity, is_bound, forged from user_cards where user_id = ${id} and card_id = ${cardOf('boss')} order by forged
      `);
      expect(rows.rows).toEqual([
        { quantity: 1, is_bound: false, forged: false },
        { quantity: 1, is_bound: true, forged: true },
      ]);
      // Pas un doublon recyclable : la carte fabriquée ne se transforme jamais en éclats.
      const dupes = await app.inject({ url: '/collection/duplicates', headers: { cookie } });
      expect(dupes.json().copies).toBe(0);
      expect((await forge(cookie, cardOf('boss'))).json().error).toBe('forge_not_enough_shards');
    });

    it('carte jamais tirée : liée, comptée dans la limite de la saison (Hall of Fame sans doublement)', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 20000 where id = ${id}`);
      // Hall of Fame : pas de doublement pour l'instant (décision du 01/11), 6 000.
      expect((await forge(cookie, cardOf('hof'))).json()).toMatchObject({
        cost: 6000,
        shards: 14000,
      });
      const { rows } = await db.execute<{ is_bound: boolean; forged: boolean }>(sql`
        select is_bound, forged from user_cards where user_id = ${id} and card_id = ${cardOf('hof')}
      `);
      expect(rows).toEqual([{ is_bound: true, forged: true }]);
      // Une carte forgée ne compte pas comme tirée (toujours le double) ; et la limite d'un
      // Hall of Fame par saison est atteinte.
      const again = await app.inject({ url: `/forge/${cardOf('hof')}`, headers: { cookie } });
      expect(again.json()).toMatchObject({ discovered: false, reason: 'season_limit' });
    });

    it('lot FEATURE_FORGE_ANY coupé : un joueur ne forge ni ne souhaite une carte jamais tirée, un admin si', async () => {
      await db.execute(
        sql`update feature_flags set enabled = false where key = 'FEATURE_FORGE_ANY'`,
      );
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 20000 where id = ${id}`);
      const status = await app.inject({ url: `/forge/${cardOf('boss')}`, headers: { cookie } });
      expect(status.json()).toMatchObject({ discovered: false, reason: 'not_discovered' });
      expect((await forge(cookie, cardOf('boss'))).json().error).toBe('forge_not_discovered');
      const wish = await app.inject({
        method: 'PUT',
        url: `/wishlist/${cardOf('boss')}`,
        headers: { cookie },
      });
      expect(wish.json().error).toBe('forge_not_discovered');
      // Un admin teste déjà le lot.
      await db.execute(sql`update users set role = 'admin' where id = ${id}`);
      expect((await forge(cookie, cardOf('boss'))).json()).toMatchObject({ cost: 1200 });
    });

    it('page Forge (FEATURE_FORGE_PAGE) : Hall of Fame au hasard, jamais choisi, 1 par saison', async () => {
      await db.execute(
        sql`insert into feature_flags (key, enabled) values ('FEATURE_FORGE_PAGE', true)`,
      );
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 20000 where id = ${id}`);
      const overview = (await app.inject({ url: '/forge', headers: { cookie } })).json();
      expect(overview).toMatchObject({
        hofPool: 6,
        limits: { hof: { used: 0, limit: 1 } },
        costs: { hof: 6000 },
      });
      // Un Hall of Fame précis ne se forge plus.
      expect((await forge(cookie, cardOf('hof'))).json().error).toBe('forge_hof_random');
      const key = randomUUID();
      const random = () =>
        app.inject({
          method: 'POST',
          url: '/forge/hof-random',
          headers: { cookie },
          payload: { idempotencyKey: key },
        });
      const first = (await random()).json();
      expect(first).toMatchObject({ cost: 6000, shards: 14000, replayed: false });
      const hofIds = Array.from({ length: 6 }, (_, i) => cardOf('hof', i + 1));
      expect(hofIds).toContain(first.cardId);
      // Double clic : même carte, rien de plus.
      expect((await random()).json()).toMatchObject({ cardId: first.cardId, replayed: true });
      const { rows } = await db.execute<{ is_bound: boolean; forged: boolean }>(sql`
        select is_bound, forged from user_cards where user_id = ${id} and card_id = ${first.cardId}
      `);
      expect(rows).toEqual([{ is_bound: true, forged: true }]);
      // Annoncée sur Discord comme un tirage (file des webhooks du bot).
      const { rows: hooks } = await db.execute<{ payload: { cardId: number; mystery: boolean } }>(
        sql`select payload from bot_webhooks where event = 'card_forged'`,
      );
      expect(hooks.map((h) => h.payload)).toContainEqual(
        expect.objectContaining({ cardId: first.cardId, mystery: true, rarity: 'hof' }),
      );
      const again = await app.inject({
        method: 'POST',
        url: '/forge/hof-random',
        headers: { cookie },
        payload: { idempotencyKey: randomUUID() },
      });
      expect(again.json().error).toBe('forge_season_limit');
    });

    it('page Forge coupée : 404 pour un joueur', async () => {
      const { cookie } = await register();
      expect((await app.inject({ url: '/forge', headers: { cookie } })).statusCode).toBe(404);
    });

    it('série de connexion (01/11) : cadeau du 7e jour, un jour manqué pardonné', async () => {
      const { cookie, id } = await register();
      // Connecté les 6 jours d'avant, sauf le 3e (pardonné) : 7 jours de série aujourd'hui.
      for (const d of [
        '2026-10-05',
        '2026-10-06',
        '2026-10-08',
        '2026-10-09',
        '2026-10-10',
        '2026-10-11',
      ]) {
        await db.execute(
          sql`insert into daily_logins (user_id, day, shards) values (${id}, ${d}, 0) on conflict do nothing`,
        );
      }
      const me = (await app.inject({ url: '/me', headers: { cookie } })).json();
      expect(me.streak).toMatchObject({ days: 7, today: { day: 7, seasonPacks: 1 } });
      expect(me.streakReward).toMatchObject({ days: 7, seasonPacks: 1 });
      const { rows } = await db.execute<{ kind: string; amount: number }>(sql`
        select kind, amount from user_rewards where user_id = ${id} and reason like 'streak:%'
      `);
      expect(rows).toEqual([{ kind: 'season_packs', amount: 1 }]);
      // Deuxième passage le même jour : rien de plus.
      const again = (await app.inject({ url: '/me', headers: { cookie } })).json();
      expect(again.streakReward).toBeNull();
    });

    it('1 Hall of Fame et 3 Boss finals par saison', async () => {
      const { cookie, id } = await register();
      await db.execute(sql`update users set shards = 100000 where id = ${id}`);
      await give(id, cardOf('hof'), 1);
      await give(id, cardOf('final'), 1);
      expect((await forge(cookie, cardOf('hof'))).statusCode).toBe(200);
      expect((await forge(cookie, cardOf('hof'))).json().error).toBe('forge_season_limit');
      for (let i = 0; i < 3; i++)
        expect((await forge(cookie, cardOf('final'))).statusCode).toBe(200);
      expect((await forge(cookie, cardOf('final'))).json().error).toBe('forge_season_limit');
      // Saison suivante (trimestre suivant tant que les saisons n'existent pas).
      now = new Date('2027-01-05T10:00:00Z');
      expect((await forge(cookie, cardOf('hof'))).statusCode).toBe(200);
    });

    it('liste de souhaits : toute carte (tirée ou non), 5 au plus, avec le coût de fabrication', async () => {
      const { cookie, id } = await register();
      const wish = (cardId: number) =>
        app.inject({ method: 'PUT', url: `/wishlist/${cardId}`, headers: { cookie } });
      // Retour #17 : une carte jamais tirée s'ajoute aussi ; une carte inconnue, non.
      expect((await wish(cardOf('hof'))).statusCode).toBe(200);
      const fresh = await app.inject({ url: '/wishlist', headers: { cookie } });
      expect(fresh.json().cards[0]).toMatchObject({ discovered: false, forgeCost: 6000 });
      await app.inject({
        method: 'DELETE',
        url: `/wishlist/${cardOf('hof')}`,
        headers: { cookie },
      });
      expect((await wish(99_999_999)).statusCode).toBe(404);
      for (let n = 1; n <= 6; n++) await give(id, cardOf('hof', n), 1);
      for (let n = 1; n <= 5; n++) expect((await wish(cardOf('hof', n))).statusCode).toBe(200);
      expect((await wish(cardOf('hof', 6))).json().error).toBe('wishlist_full');
      // Ajouter deux fois la même carte ne compte pas.
      expect((await wish(cardOf('hof', 1))).statusCode).toBe(200);
      const list = await app.inject({ url: '/wishlist', headers: { cookie } });
      expect(list.json()).toMatchObject({ shards: 300, size: 5 });
      expect(list.json().cards).toHaveLength(5);
      expect(list.json().cards[0]).toMatchObject({ rarity: 'hof', forgeCost: 6000 });
      await app.inject({
        method: 'DELETE',
        url: `/wishlist/${cardOf('hof', 1)}`,
        headers: { cookie },
      });
      expect((await wish(cardOf('hof', 6))).statusCode).toBe(200);
    });

    it('lot coupé : la forge n’existe pas pour un joueur', async () => {
      await db.execute(sql`update feature_flags set enabled = false`);
      const { cookie } = await register();
      expect((await forge(cookie, cardOf('boss'))).statusCode).toBe(404);
    });
  });

  describe('missions', () => {
    type Mission = {
      id: number;
      period: string;
      code: string;
      progress: number;
      target: number;
      completed: boolean;
      canReroll: boolean;
      rewardShards: number;
    };
    const missions = async (cookie: string) =>
      (await app.inject({ url: '/missions', headers: { cookie } })).json<{ missions: Mission[] }>()
        .missions;
    const open = async (cookie: string, n: number) => {
      for (let i = 0; i < n; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/packs/open',
          headers: { cookie },
          payload: { packTypeId: 1, idempotencyKey: randomUUID() },
        });
        expect(res.statusCode).toBe(200);
      }
    };

    it('3 du jour, 3 de la semaine et 1 découverte, stables dans la journée', async () => {
      const { cookie } = await register();
      const list = await missions(cookie);
      expect(list.map((m) => m.period)).toEqual([
        'discovery',
        'day',
        'day',
        'day',
        'week',
        'week',
        'week',
      ]);
      expect(list[0]).toMatchObject({ code: 'disc_set', rewardShards: 20 });
      expect((await missions(cookie)).map((m) => m.code)).toEqual(list.map((m) => m.code));
    });

    it('avancent avec le jeu et versent la récompense une seule fois', async () => {
      const { cookie, id } = await register();
      // Mission découverte du 1er jour : regarder un set.
      await app.inject({ url: '/sets/decade/2000', headers: { cookie } });
      expect((await missions(cookie))[0]).toMatchObject({ code: 'disc_set', completed: true });
      await db.execute(sql`update users set packs_available = 10 where id = ${id}`);
      await open(cookie, 10);
      const list = await missions(cookie);
      const week = list.find((m) => m.code === 'week_open_100');
      if (week) expect(week.progress).toBe(10);
      const day = list.find((m) => m.code === 'day_open_10');
      if (day) expect(day.completed).toBe(true);
      const { rows } = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from currency_ledger where user_id = ${id} and reason = 'mission'
      `);
      expect(rows[0]!.n).toBe(list.filter((m) => m.completed).length);
    });

    it('une mission du jour se remplace une fois par jour, jamais une mission réussie', async () => {
      const { cookie } = await register();
      const day = (await missions(cookie)).filter((m) => m.period === 'day');
      const reroll = (id: number) =>
        app.inject({ method: 'POST', url: `/missions/${id}/reroll`, headers: { cookie } });
      const res = await reroll(day[0]!.id);
      expect(res.statusCode).toBe(200);
      const after = res.json<{ missions: Mission[] }>().missions.filter((m) => m.period === 'day');
      expect(after.map((m) => m.code)).not.toContain(day[0]!.code);
      expect(new Set(after.map((m) => m.code)).size).toBe(3);
      expect(after.every((m) => !m.canReroll)).toBe(true);
      expect((await reroll(day[1]!.id)).json().error).toBe('reroll_used');
      // Le lendemain : nouvelles missions, nouveau remplacement.
      now = new Date('2026-10-13T08:00:00Z');
      expect(
        (await missions(cookie)).filter((m) => m.period === 'day').every((m) => m.canReroll),
      ).toBe(true);
    });

    it('après 7 jours, plus de mission découverte', async () => {
      const { cookie } = await register();
      now = new Date('2026-10-19T08:00:00Z');
      expect((await missions(cookie)).some((m) => m.period === 'discovery')).toBe(false);
    });

    it('lot coupé : ni missions ni récompense', async () => {
      await db.execute(sql`update feature_flags set enabled = false`);
      const { cookie, id } = await register();
      expect((await app.inject({ url: '/missions', headers: { cookie } })).statusCode).toBe(404);
      await open(cookie, 10);
      const { rows } = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from user_missions where user_id = ${id}`,
      );
      expect(rows[0]!.n).toBe(0);
    });
  });

  describe('7 premiers jours', () => {
    beforeAll(async () => {
      // Franchise Mario : une carte Combo et un Starter du pool.
      await db.execute(
        sql`insert into franchises (id, name, slug) values (845, 'Mario', 'mario'), (846, 'Zelda', 'the-legend-of-zelda') on conflict do nothing`,
      );
      await db.execute(sql`
        insert into game_franchises (game_id, franchise_id) values (${cardOf('combo', 2)}, 845), (${cardOf('starter', 3)}, 845)
          on conflict do nothing
      `);
    });

    const openOne = async (cookie: string) => {
      const opened = await app.inject({
        method: 'POST',
        url: '/packs/open',
        headers: { cookie },
        payload: { packTypeId: 1, idempotencyKey: randomUUID() },
      });
      const all = await app.inject({
        method: 'POST',
        url: `/packs/openings/${opened.json().openingId}/reveal-all`,
        headers: { cookie },
      });
      return all.json<{ cards: { cardId: number }[] }>().cards.map((c) => c.cardId);
    };

    it('franchise favorite : le 1er pack en contient un jeu, Combo ou mieux si possible', async () => {
      const { cookie } = await register();
      const onboarding = await app.inject({ url: '/onboarding', headers: { cookie } });
      expect(onboarding.json()).toMatchObject({ day: 0, firstWeek: true, favorite: null });
      expect(onboarding.json().franchises.map((f: { slug: string }) => f.slug)).toEqual([
        'the-legend-of-zelda',
        'mario',
      ]);
      expect(onboarding.json().canChange).toBe(true);
      const chosen = await app.inject({
        method: 'PUT',
        url: '/me/favorite-franchise',
        headers: { cookie },
        payload: { slug: 'mario' },
      });
      expect(chosen.statusCode).toBe(200);
      // Pool de test tout Starter : la Combo Mario ne peut venir que de la franchise favorite.
      expect(await openOne(cookie)).toContain(cardOf('combo', 2));
      expect(await openOne(cookie)).not.toContain(cardOf('combo', 2));
    });

    it('libre la 1re semaine, puis un changement par saison ; refuse une franchise hors liste', async () => {
      const { cookie } = await register();
      const put = (slug: string) =>
        app.inject({
          method: 'PUT',
          url: '/me/favorite-franchise',
          headers: { cookie },
          payload: { slug },
        });
      expect((await put('tetris')).statusCode).toBe(400);
      // 1re semaine : autant de changements qu'on veut.
      expect((await put('mario')).statusCode).toBe(200);
      expect((await put('the-legend-of-zelda')).statusCode).toBe(200);
      expect((await put('mario')).statusCode).toBe(200);
      // Ensuite : un seul par saison (trimestre hors saison) ; garder la même ne compte pas.
      now = new Date('2026-10-19T08:00:00Z');
      expect((await put('mario')).statusCode).toBe(200);
      expect((await put('the-legend-of-zelda')).statusCode).toBe(200);
      expect((await put('mario')).json().error).toBe('favorite_season_limit');
      const onboarding = await app.inject({ url: '/onboarding', headers: { cookie } });
      expect(onboarding.json()).toMatchObject({
        favorite: 'the-legend-of-zelda',
        canChange: false,
      });
      now = new Date('2027-01-05T10:00:00Z');
      expect((await put('mario')).statusCode).toBe(200);
    });

    it('lot FEATURE_FAVORITE_BOOST coupé : choix pendant la 1re semaine seulement', async () => {
      await db.execute(
        sql`update feature_flags set enabled = false where key = 'FEATURE_FAVORITE_BOOST'`,
      );
      const { cookie } = await register();
      const put = (slug: string) =>
        app.inject({
          method: 'PUT',
          url: '/me/favorite-franchise',
          headers: { cookie },
          payload: { slug },
        });
      expect((await put('mario')).statusCode).toBe(200);
      now = new Date('2026-10-19T08:00:00Z');
      expect((await put('the-legend-of-zelda')).json().error).toBe('first_week_over');
      const onboarding = await app.inject({ url: '/onboarding', headers: { cookie } });
      expect(onboarding.json().canChange).toBe(false);
    });

    it('cadeau de la 1re semaine en attente à partir du 7e jour, une seule fois', async () => {
      const { cookie, id } = await register();
      await app.inject({ url: '/me', headers: { cookie } });
      now = new Date('2026-10-18T09:00:00Z');
      await app.inject({ url: '/me', headers: { cookie } });
      now = new Date('2026-10-19T09:00:00Z');
      await app.inject({ url: '/me', headers: { cookie } });
      const { rows } = await db.execute(sql`
        select kind, amount, reason from user_rewards where user_id = ${id}
      `);
      expect(rows).toEqual([{ kind: 'season_packs', amount: 2, reason: 'first_week' }]);
      const onboarding = await app.inject({ url: '/onboarding', headers: { cookie } });
      expect(onboarding.json().pendingRewards).toEqual([{ kind: 'season_packs', amount: 2 }]);
    });
  });
});

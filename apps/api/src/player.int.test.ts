import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { DEFAULT_PACK_ODDS, DEFAULT_RARITY_PARAMS, type Rarity } from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { staffCookieByName } from './test-staff';

const url = process.env.TEST_DATABASE_URL;
const MIN = 60_000;

/** Pool de test : aucun Hall of Fame, pour vérifier la descente de rareté. */
const POOL: [Rarity, number][] = [
  ['starter', 12],
  ['bonus', 6],
  ['combo', 4],
  ['boss', 3],
  ['final', 2],
];

describe.skipIf(!url)('API joueur (intégration, TEST_DATABASE_URL)', () => {
  let db: Db;
  let settings: Settings;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-13T12:00:00Z');
  let counter = 0;
  let seriesId = 0;
  /** Par défaut : rareté la plus basse de chaque emplacement, cartes qui défilent dans le pool. */
  let rng: (max: number) => number = (max) => (max === 10_000 ? 0 : counter++ % max);
  let packTypeId = 0;

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    settings = createSettings(db);
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, events, draw_pool, draw_pool_counts, pack_types, cards, series, games restart identity cascade`,
    );

    let id = 0;
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    seriesId = s!.id;
    const [type] = await db
      .insert(packTypes)
      .values({ code: 'standard', name: 'Pack standard', odds: DEFAULT_PACK_ODDS })
      .returning();
    packTypeId = type!.id;
    for (const [rarity, n] of POOL) {
      for (let i = 1; i <= n; i++) {
        id++;
        await db.insert(games).values({ id, name: `Jeu ${rarity} ${i}`, slug: `jeu-${id}` });
        const [card] = await db
          .insert(cards)
          .values({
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
          })
          .returning();
        await db.insert(drawPool).values({ packTypeId, rarity, idx: i, cardId: card!.id });
      }
      await db.insert(drawPoolCounts).values({ packTypeId, rarity, n });
    }

    app = await buildApp({
      db,
      settings,
      rateLimit: false,
      cookieSecure: false,
      pack: { max: 10, regenMs: 5 * MIN },
      randomInt: (max) => rng(max),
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
    await db.execute(sql`truncate users restart identity cascade`);
    now = new Date('2026-10-13T12:00:00Z');
    counter = 0;
    rng = (max) => (max === 10_000 ? 0 : counter++ % max);
  });

  const account = {
    username: 'Link_64',
    email: 'link@hyrule.fr',
    password: 'triforce-courage',
    countryCode: 'FR',
    ageConfirmed: true,
    termsAccepted: true,
  };

  async function register(body = account): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/auth/register', payload: body });
    expect(res.statusCode).toBe(201);
    const cookie = res.cookies.find((c) => c.name === 'pixpedia_session');
    expect(cookie?.httpOnly).toBe(true);
    return `pixpedia_session=${cookie!.value}`;
  }

  /**
   * Ouvre puis révèle tout, comme « Tout révéler » côté front : la réponse d'ouverture ne
   * contient aucune carte (règle anti-fuite), on les ajoute pour les assertions.
   */
  async function withReveal(res: Awaited<ReturnType<typeof app.inject>>, cookie: string) {
    if (res.statusCode !== 200) return res;
    const body = res.json();
    const all = await app.inject({
      method: 'POST',
      url: `/packs/openings/${body.openingId}/reveal-all`,
      headers: { cookie },
    });
    const merged = { ...body, cards: all.json().cards };
    return { statusCode: res.statusCode, json: () => merged, raw: body };
  }

  const open = async (cookie: string, key = randomUUID(), id = packTypeId) =>
    withReveal(
      await app.inject({
        method: 'POST',
        url: '/packs/open',
        headers: { cookie },
        payload: { packTypeId: id, idempotencyKey: key },
      }),
      cookie,
    );

  const me = async (cookie: string) =>
    (await app.inject({ url: '/me', headers: { cookie } })).json();

  describe('comptes', () => {
    it('inscrit un joueur avec 10 packs et des monnaies à zéro', async () => {
      const cookie = await register();
      expect(await me(cookie)).toMatchObject({
        username: 'Link_64',
        countryCode: 'FR',
        emailVerified: false,
        packsAvailable: 10,
        nextPackAt: null,
        shards: 0,
        coins: 0,
      });
      const [row] = (
        await db.execute<{ password_hash: string }>(sql`select password_hash from users`)
      ).rows;
      expect(row!.password_hash).toMatch(/^\$argon2id\$/);
    });

    it('refuse un pseudo ou un email déjà pris, sans tenir compte de la casse', async () => {
      await register();
      const dupName = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { ...account, email: 'autre@hyrule.fr', username: 'LINK_64' },
      });
      expect(dupName.json()).toEqual({ error: 'username_taken' });
      const dupMail = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { ...account, username: 'Zelda', email: 'LINK@hyrule.fr' },
      });
      expect(dupMail.statusCode).toBe(409);
    });

    it('refuse une inscription sans la case des 15 ans', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { ...account, ageConfirmed: false },
      });
      expect(res.statusCode).toBe(400);
    });

    it('connecte, refuse un mauvais mot de passe, déconnecte', async () => {
      await register();
      const bad = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: account.email, password: 'mauvais-mdp' },
      });
      expect(bad.statusCode).toBe(401);
      const unknown = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'inconnu@x.fr', password: 'peu-importe' },
      });
      expect(unknown.json()).toEqual({ error: 'invalid_credentials' });

      const ok = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'LINK@hyrule.fr', password: account.password },
      });
      expect(ok.statusCode).toBe(200);
      const cookie = `pixpedia_session=${ok.cookies.find((c) => c.name === 'pixpedia_session')!.value}`;
      expect((await app.inject({ url: '/me', headers: { cookie } })).statusCode).toBe(200);

      await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie } });
      expect((await app.inject({ url: '/me', headers: { cookie } })).statusCode).toBe(401);
    });

    it('pose le cookie de session sur le chemin configuré (/pixpedia/ en prod)', async () => {
      const prod = await buildApp({
        db,
        rateLimit: false,
        cookieSecure: true,
        cookiePath: '/pixpedia/',
      });
      const res = await prod.inject({ method: 'POST', url: '/auth/register', payload: account });
      await prod.close();
      const cookie = res.cookies.find((c) => c.name === 'pixpedia_session');
      expect(cookie).toMatchObject({
        path: '/pixpedia/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      });
    });

    it('limite les inscriptions à 5 par heure et par IP', async () => {
      const limited = await buildApp({ db, cookieSecure: false });
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await limited.inject({
          method: 'POST',
          url: '/auth/register',
          payload: { ...account, username: `joueur${i}`, email: `j${i}@x.fr` },
        });
        codes.push(res.statusCode);
      }
      await limited.close();
      expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
    });

    it('protège les routes joueur', async () => {
      expect((await app.inject({ url: '/me' })).statusCode).toBe(401);
      expect((await app.inject({ url: '/collection' })).statusCode).toBe(401);
      const res = await app.inject({
        method: 'POST',
        url: '/packs/open',
        payload: { packTypeId, idempotencyKey: randomUUID() },
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('ouverture de pack', () => {
    it('donne 5 cartes différentes, libres, et consomme un pack', async () => {
      const cookie = await register();
      const res = await open(cookie);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.cards).toHaveLength(5);
      expect(new Set(body.cards.map((c: { cardId: number }) => c.cardId)).size).toBe(5);
      expect(body.cards.map((c: { rarity: string }) => c.rarity)).toEqual([
        'starter',
        'starter',
        'starter',
        'bonus',
        'combo',
      ]);
      expect(body.cards.every((c: { isNew: boolean }) => c.isNew)).toBe(true);
      expect(body.cards[0]).toMatchObject({
        rarityLabel: 'Starter',
        cost: 1,
        familyLabel: 'Action',
        atk: 50,
      });
      expect(body).toMatchObject({ packsAvailable: 9, pityCounter: 1, replayed: false });
      expect(new Date(body.nextPackAt).getTime()).toBe(now.getTime() + 5 * MIN);

      const bound = await db.execute(sql`select count(*)::int n from user_cards where is_bound`);
      expect(bound.rows[0]).toEqual({ n: 0 });
    });

    it('rejoue la même clé sans tirer de nouveau (double clic)', async () => {
      const cookie = await register();
      const key = randomUUID();
      const first = (await open(cookie, key)).json();
      const second = (await open(cookie, key)).json();
      expect(second.replayed).toBe(true);
      expect(second.cards.map((c: { cardId: number }) => c.cardId)).toEqual(
        first.cards.map((c: { cardId: number }) => c.cardId),
      );
      expect(second.packsAvailable).toBe(9);
      const total = await db.execute(sql`select sum(quantity)::int n from user_cards`);
      expect(total.rows[0]).toEqual({ n: 5 });
    });

    it('ouverture groupée (05/12) : ordre, rejeu sans double débit, arrêt au stock vide', async () => {
      const cookie = await register();
      const batch = (idempotencyKeys: string[]) =>
        app.inject({
          method: 'POST',
          url: '/packs/open-batch',
          headers: { cookie },
          payload: { packTypeId, idempotencyKeys },
        });
      const keys = Array.from({ length: 7 }, () => randomUUID());
      const first = await batch(keys);
      expect(first.statusCode).toBe(200);
      const openings = first.json().openings as {
        openingId: number;
        total: number;
        revealed: unknown[];
        packsAvailable: number;
        replayed: boolean;
      }[];
      expect(openings).toHaveLength(7);
      // Anti-fuite : aucun détail de carte avant la révélation, comme `/packs/open`.
      expect(openings.every((o) => o.total === 5 && o.revealed.length === 0)).toBe(true);
      expect(openings.map((o) => o.packsAvailable)).toEqual([9, 8, 7, 6, 5, 4, 3]);
      expect(JSON.stringify(first.json())).not.toMatch(/rarity|cardId|finish/);

      // Même requête renvoyée (réponse perdue) : mêmes tirages, rien de débité en plus.
      const again = (await batch(keys)).json();
      expect(again.openings.map((o: { openingId: number }) => o.openingId)).toEqual(
        openings.map((o) => o.openingId),
      );
      expect(again.openings.every((o: { replayed: boolean }) => o.replayed)).toBe(true);
      expect((await me(cookie)).packsAvailable).toBe(3);

      // 5 demandés pour 3 en stock : 3 ouverts, puis l'erreur, sans rien débiter de plus.
      const partial = await batch(Array.from({ length: 5 }, () => randomUUID()));
      expect(partial.statusCode).toBe(200);
      expect(partial.json().openings).toHaveLength(3);
      expect(partial.json().error).toBe('no_packs_available');
      expect((await me(cookie)).packsAvailable).toBe(0);
      const { rows } = await db.execute<{ n: number }>(
        sql`select count(*)::int n from pack_openings`,
      );
      expect(rows[0]).toEqual({ n: 10 });

      // Stock vide dès le premier : refus direct, comme une ouverture seule.
      const empty = await batch([randomUUID(), randomUUID()]);
      expect(empty.statusCode).toBe(409);
      expect(empty.json()).toEqual({ error: 'no_packs_available' });

      // Clés en double ou trop nombreuses : refusées avant toute ouverture.
      const dup = randomUUID();
      expect((await batch([dup, dup])).statusCode).toBe(400);
      expect((await batch(Array.from({ length: 21 }, () => randomUUID()))).statusCode).toBe(400);
    });

    it('révélation groupée (05/12) : toutes les cartes au classeur, une fois, joueur seul', async () => {
      const cookie = await register();
      const opened = (
        await app.inject({
          method: 'POST',
          url: '/packs/open-batch',
          headers: { cookie },
          payload: { packTypeId, idempotencyKeys: [randomUUID(), randomUUID(), randomUUID()] },
        })
      ).json().openings as { openingId: number }[];
      const ids = opened.map((o) => o.openingId);
      const reveal = (who: string, list = ids) =>
        app.inject({
          method: 'POST',
          url: '/packs/openings/reveal-batch',
          headers: { cookie: who },
          payload: { ids: list },
        });
      const owned = async () =>
        (
          await db.execute<{ n: number }>(
            sql`select coalesce(sum(quantity), 0)::int n from user_cards`,
          )
        ).rows[0]!.n;

      // Rien au classeur avant la révélation (anti-fuite).
      expect(await owned()).toBe(0);
      // Ouverture d'un autre joueur : refusée, rien de révélé.
      const other = await register({ ...account, username: 'Zelda_64', email: 'zelda@hyrule.fr' });
      expect((await reveal(other)).statusCode).toBe(404);
      expect(await owned()).toBe(0);

      const res = await reveal(cookie);
      expect(res.statusCode).toBe(200);
      const body = res.json() as { openings: { openingId: number; cards: { cardId: number }[] }[] };
      expect(body.openings.map((o) => o.openingId)).toEqual(ids);
      expect(body.openings.every((o) => o.cards.length === 5)).toBe(true);
      expect(await owned()).toBe(15);

      // Nouvel envoi : mêmes cartes, aucun exemplaire ajouté deux fois.
      const again = (await reveal(cookie)).json() as typeof body;
      expect(again.openings.flatMap((o) => o.cards.map((c) => c.cardId))).toEqual(
        body.openings.flatMap((o) => o.cards.map((c) => c.cardId)),
      );
      expect(await owned()).toBe(15);
      const { rows } = await db.execute<{ n: number }>(sql`
        select count(*)::int n from pack_openings
        where revealed_count = jsonb_array_length(cards)
      `);
      expect(rows[0]).toEqual({ n: 3 });
    });

    it('bloque à 0 pack puis recharge 1 pack toutes les 5 minutes', async () => {
      const cookie = await register();
      for (let i = 0; i < 10; i++) expect((await open(cookie)).statusCode).toBe(200);
      const empty = await open(cookie);
      expect(empty.statusCode).toBe(409);
      expect(empty.json()).toEqual({ error: 'no_packs_available' });

      now = new Date(now.getTime() + 5 * MIN);
      expect((await me(cookie)).packsAvailable).toBe(1);
      expect((await open(cookie)).statusCode).toBe(200);
    });

    it('garantit un Boss au 11e pack après 10 packs sans Boss', async () => {
      const cookie = await register();
      for (let i = 0; i < 10; i++) await open(cookie);
      expect((await me(cookie)).pityCounter).toBe(10);
      now = new Date(now.getTime() + 5 * MIN);
      const body = (await open(cookie)).json();
      expect(body.cards[4].rarity).toBe('boss');
      expect(body.pityCounter).toBe(0);
    });

    it('descend d’une rareté quand le pool est vide (aucun Hall of Fame)', async () => {
      const cookie = await register();
      rng = (max) => (max === 10_000 ? 9_999 : counter++ % max);
      const body = (await open(cookie)).json();
      expect(body.cards[4].rarity).toBe('final');
      expect(body.pityCounter).toBe(0);
    });

    it('audit A3 : chaque tirage est journalisé (taux appliqués, garantie, pool, attendu)', async () => {
      const cookie = await register();
      for (let i = 0; i < 10; i++) await open(cookie);
      now = new Date(now.getTime() + 5 * MIN);
      const pity = (await open(cookie)).json();
      const { rows } = await db.execute<{
        opening_id: number;
        category: string;
        odds: Record<string, number>[];
        odds_version: string;
        pool: Record<string, number>;
        result: string[];
        expected: Record<string, number>;
        pity_before: number;
        pity_after: number;
      }>(sql`
        select l.* from pack_draw_log l join pack_openings o on o.id = l.opening_id
        join users u on u.id = o.user_id order by l.opening_id
      `);
      // Une ligne par ouverture, dans la même transaction.
      expect(rows).toHaveLength(11);
      const last = rows.at(-1)!;
      expect(Number(last.opening_id)).toBe(pity.openingId);
      expect(last).toMatchObject({ category: 'classique', pity_before: 10, pity_after: 0 });
      expect(last.odds_version).toMatch(/^[0-9a-f]{16}$/);
      expect(last.result).toHaveLength(5);
      expect(last.result[4]).toBe('boss');
      // Garantie : le 5e emplacement ne peut plus être sous Boss ; repli : pas de Hall of Fame.
      expect(Object.keys(last.odds[4]!).sort()).toEqual(['boss', 'final']);
      expect(last.pool.hof ?? 0).toBe(0);
      const sum = Object.values(last.expected).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(5, 6);
      expect(rows[0]).toMatchObject({ pity_before: 0, pity_after: 1 });
    });

    it('marque comme non nouvelles les cartes déjà possédées', async () => {
      const cookie = await register();
      await open(cookie);
      counter = 0;
      const body = (await open(cookie)).json();
      expect(body.cards.every((c: { isNew: boolean }) => !c.isNew)).toBe(true);
    });

    it('sérialise deux ouvertures simultanées : le dernier pack ne sort qu’une fois', async () => {
      const cookie = await register();
      for (let i = 0; i < 9; i++) await open(cookie);
      const results = await Promise.all([open(cookie), open(cookie)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const n = await db.execute(sql`select count(*)::int n from pack_openings`);
      expect(n.rows[0]).toEqual({ n: 10 });
    });

    it('refuse un pack inconnu ou une clé invalide', async () => {
      const cookie = await register();
      const unknown = await app.inject({
        method: 'POST',
        url: '/packs/open',
        headers: { cookie },
        payload: { packTypeId: 999, idempotencyKey: randomUUID() },
      });
      expect(unknown.statusCode).toBe(404);
      const badKey = await app.inject({
        method: 'POST',
        url: '/packs/open',
        headers: { cookie },
        payload: { packTypeId, idempotencyKey: '123' },
      });
      expect(badKey.statusCode).toBe(400);
    });

    it('publie les taux de drop', async () => {
      const body = (await app.inject({ url: '/packs' })).json();
      expect(body.packs[0]).toMatchObject({ code: 'standard', cost: 0 });
      expect(body.packs[0].odds[4]).toEqual({ combo: 70, boss: 22, final: 7, hof: 1 });
    });
  });

  describe('détail d’une carte', () => {
    it('renvoie la vue complète, avec l’attribution IGDB', async () => {
      const res = await app.inject({ url: '/cards/1' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        cardId: 1,
        number: '#0001',
        seriesCode: 'T0',
        rarity: 'starter',
        rarityLabel: 'Starter',
        cost: 1,
        platform: null,
        igdbUrl: 'https://www.igdb.com/games/jeu-1',
        owned: [],
        discovered: false,
      });
    });

    it('indique les exemplaires possédés par le joueur connecté', async () => {
      const cookie = await register();
      const first = (await open(cookie)).json().cards[0];
      expect(first).toMatchObject({ number: expect.stringMatching(/^#\d{4}$/), seriesCode: 'T0' });
      const res = (await app.inject({ url: `/cards/${first.cardId}`, headers: { cookie } })).json();
      expect(res.owned).toEqual([
        expect.objectContaining({ finish: first.finish, isBound: false, quantity: 1 }),
      ]);
      expect(res.discovered).toBe(true);
    });

    it('une carte tirée mais pas encore révélée n’est pas découverte (dos standard)', async () => {
      const cookie = await register();
      const opened = (
        await app.inject({
          method: 'POST',
          url: '/packs/open',
          headers: { cookie },
          payload: { packTypeId, idempotencyKey: randomUUID() },
        })
      ).json();
      const { rows } = await db.execute<{ card_id: number }>(
        sql`select (c->>'cardId')::int as card_id from pack_openings, jsonb_array_elements(cards) c
            where id = ${opened.openingId} limit 1`,
      );
      const card = (
        await app.inject({ url: `/cards/${rows[0]!.card_id}`, headers: { cookie } })
      ).json();
      expect(card.discovered).toBe(false);
    });

    it('cache un jeu sorti du catalogue à ceux qui ne le possèdent pas', async () => {
      await db.execute(sql`update games set status = 'quarantine' where id = 2`);
      expect((await app.inject({ url: '/cards/2' })).statusCode).toBe(404);
      await db.execute(sql`update games set status = 'eligible' where id = 2`);
      expect((await app.inject({ url: '/cards/abc' })).statusCode).toBe(400);
      expect((await app.inject({ url: '/cards/99999' })).statusCode).toBe(404);
    });
  });

  describe('échantillon de la page d’accueil', () => {
    it('une carte du pool du pack standard par rareté demandée, sans doublon', async () => {
      const res = await app.inject({ url: '/catalogue/sample?rarities=starter,starter,combo' });
      expect(res.statusCode).toBe(200);
      const { cards: got } = res.json<{ cards: { cardId: number; rarity: Rarity }[] }>();
      expect(got.map((c) => c.rarity)).toEqual(['starter', 'starter', 'combo']);
      expect(new Set(got.map((c) => c.cardId)).size).toBe(3);
      const { rows } = await db.execute<{ card_id: number }>(
        sql`select card_id from draw_pool where pack_type_id = ${packTypeId}`,
      );
      const pool = new Set(rows.map((r) => r.card_id));
      for (const c of got) expect(pool.has(c.cardId)).toBe(true);
    });

    it('ne montre jamais un jeu en quarantaine, même resté dans le pool', async () => {
      await db.execute(sql`update games g set status = 'quarantine' from cards c
        where c.game_id = g.id and c.rarity = 'combo'`);
      try {
        const res = await app.inject({ url: '/catalogue/sample?rarities=combo,combo,bonus' });
        const { cards: got } = res.json<{ cards: { rarity: Rarity }[] }>();
        expect(got.map((c) => c.rarity)).toEqual(['bonus']);
      } finally {
        await db.execute(sql`update games g set status = 'eligible' from cards c
          where c.game_id = g.id and c.rarity = 'combo'`);
      }
    });

    it('refuse une liste vide, inconnue ou trop longue', async () => {
      for (const q of [
        '',
        '?rarities=',
        '?rarities=mythique',
        `?rarities=${'bonus,'.repeat(6)}bonus`,
      ]) {
        expect((await app.inject({ url: `/catalogue/sample${q}` })).statusCode).toBe(400);
      }
    });
  });

  describe('éclats', () => {
    it('recycle les doublons en éclats, en gardant un exemplaire', async () => {
      const cookie = await register();
      await open(cookie);
      counter = 0;
      await open(cookie); // mêmes cartes : 5 doublons (3 Starter, 1 Bonus, 1 Combo)

      const preview = (
        await app.inject({ url: '/collection/duplicates', headers: { cookie } })
      ).json();
      expect(preview).toMatchObject({ copies: 5, shards: 3 * 1 + 3 + 10, boundShards: 0 });

      const key = randomUUID();
      const bulk = () =>
        app.inject({
          method: 'POST',
          url: '/cards/recycle-duplicates',
          headers: { cookie },
          payload: { idempotencyKey: key },
        });
      const res = await bulk();
      expect(res.json()).toMatchObject({
        copies: 5,
        shardsGained: 16,
        shards: 16,
        replayed: false,
      });
      // Double clic : même clé, même résultat, rien de recyclé deux fois.
      expect((await bulk()).json()).toMatchObject({ copies: 5, shards: 16, replayed: true });
      expect((await me(cookie)).shards).toBe(16);
      const q = await db.execute(
        sql`select sum(quantity)::int n, count(*)::int rows from user_cards`,
      );
      expect(q.rows[0]).toEqual({ n: 5, rows: 5 });
      const ledger = await db.execute(
        sql`select sum(delta)::int s, count(*)::int n from currency_ledger where reason = 'recycle'`,
      );
      // Une ligne par carte transformée (3 Starter, 1 Bonus, 1 Combo).
      expect(ledger.rows[0]).toEqual({ s: 16, n: 5 });
    });

    it('filtre l’action groupée par rareté', async () => {
      const cookie = await register();
      await open(cookie);
      counter = 0;
      await open(cookie);
      const starters = (
        await app.inject({ url: '/collection/duplicates?rarity=starter', headers: { cookie } })
      ).json();
      expect(starters).toMatchObject({ copies: 3, shards: 3 });
      const res = await app.inject({
        method: 'POST',
        url: '/cards/recycle-duplicates',
        headers: { cookie },
        payload: { idempotencyKey: randomUUID(), rarities: ['starter', 'bonus'] },
      });
      expect(res.json()).toMatchObject({ copies: 4, shardsGained: 3 + 3 });
      const left = (
        await app.inject({ url: '/collection/duplicates', headers: { cookie } })
      ).json();
      expect(left).toMatchObject({ copies: 1, shards: 10 });
    });

    it('recycle séparément les exemplaires normaux et Combat de la même carte', async () => {
      const cookie = await register();
      const card = (await open(cookie)).json().cards[0]!;
      const userId = (await me(cookie)).id as number;
      await db.execute(sql`
        update user_cards set quantity = 4
        where user_id = ${userId} and card_id = ${card.cardId} and finish = ${card.finish}
          and is_bound = false and combat = false
      `);
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, quantity, combat)
        values (${userId}, ${card.cardId}, ${card.finish}, 3, true)
      `);

      const listed = (
        await app.inject({ url: '/collection/duplicates', headers: { cookie } })
      ).json();
      expect(
        listed.items.filter((item: { cardId: number }) => item.cardId === card.cardId),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ combat: false, quantity: 3 }),
          expect.objectContaining({ combat: true, quantity: 2 }),
        ]),
      );

      const recycled = await app.inject({
        method: 'POST',
        url: '/cards/recycle-duplicates',
        headers: { cookie },
        payload: { idempotencyKey: randomUUID() },
      });
      expect(recycled.statusCode).toBe(200);
      expect(recycled.json()).toMatchObject({ copies: 5, shardsGained: 5 });
      const remaining = await db.execute<{ combat: boolean; quantity: number }>(sql`
        select combat, quantity from user_cards
        where user_id = ${userId} and card_id = ${card.cardId} and finish = ${card.finish}
        order by combat
      `);
      expect(remaining.rows).toEqual([
        { combat: false, quantity: 1 },
        { combat: true, quantity: 1 },
      ]);
    });

    it('recycle un grand nombre de lignes sans perdre de cartes ni d’éclats', async () => {
      const cookie = await register();
      const userId = (await me(cookie)).id as number;
      const size = 250;
      await db.execute(sql`
        insert into games (id, name, slug)
        select 10000 + g, 'Bulk Recycle ' || g::text, 'bulk-recycle-' || g::text
        from generate_series(1, ${size}) as g
      `);
      await db.execute(sql`
        insert into cards (series_id, game_id, number, rarity, score_at_print, atk, def, hp, spd, family)
        select ${seriesId}, 10000 + g, 10000 + g, 'starter', 0, 50, 50, 50, 50, 'action'
        from generate_series(1, ${size}) as g
      `);
      await db.execute(sql`
        insert into user_cards (user_id, card_id, quantity)
        select ${userId}, id, 2 from cards
        where series_id = ${seriesId} and number between 10001 and ${10000 + size}
      `);

      const key = randomUUID();
      const recycled = await app.inject({
        method: 'POST',
        url: '/cards/recycle-duplicates',
        headers: { cookie },
        payload: { idempotencyKey: key },
      });
      expect(recycled.statusCode).toBe(200);
      expect(recycled.json()).toMatchObject({
        copies: size,
        shardsGained: size,
        capped: false,
      });
      const inventory = await db.execute<{ rows: number; quantity: number }>(sql`
        select count(*)::int as rows, sum(quantity)::int as quantity
        from user_cards where user_id = ${userId}
      `);
      expect(inventory.rows[0]).toEqual({ rows: size, quantity: size });
      const ledger = await db.execute<{ rows: number; shards: number }>(sql`
        select count(*)::int as rows, sum(delta)::int as shards
        from currency_ledger where user_id = ${userId} and reason = 'recycle'
      `);
      expect(ledger.rows[0]).toEqual({ rows: size, shards: size });

      // Réponse perdue puis nouvel envoi (même clé) : résultat d'origine, rien recyclé deux fois.
      const replay = await app.inject({
        method: 'POST',
        url: '/cards/recycle-duplicates',
        headers: { cookie },
        payload: { idempotencyKey: key },
      });
      expect(replay.json()).toMatchObject({ copies: size, replayed: true });
      expect(
        (
          await db.execute<{ quantity: number }>(
            sql`select sum(quantity)::int as quantity from user_cards where user_id = ${userId}`,
          )
        ).rows[0],
      ).toEqual({ quantity: size });
    });

    it('très grande quantité sur une seule ligne : un exemplaire gardé', async () => {
      const cookie = await register();
      const card = (await open(cookie)).json().cards[0]!;
      const userId = (await me(cookie)).id as number;
      await db.execute(sql`
        update user_cards set quantity = 5001
        where user_id = ${userId} and card_id = ${card.cardId} and combat = false
      `);
      const before = (await me(cookie)).shards as number;
      const res = await app.inject({
        method: 'POST',
        url: '/cards/recycle-duplicates',
        headers: { cookie },
        payload: { idempotencyKey: randomUUID() },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().copies).toBeGreaterThanOrEqual(5000);
      const { rows } = await db.execute<{ quantity: number }>(sql`
        select quantity from user_cards where user_id = ${userId} and card_id = ${card.cardId}
      `);
      expect(rows).toEqual([{ quantity: 1 }]);
      expect((await me(cookie)).shards).toBe(before + res.json().shardsGained);
    });

    it('fiche carte : l’exemplaire désigné (copyId) est le seul touché', async () => {
      const cookie = await register();
      const card = (await open(cookie)).json().cards[0]!;
      const userId = (await me(cookie)).id as number;
      await db.execute(sql`
        update user_cards set quantity = 4
        where user_id = ${userId} and card_id = ${card.cardId} and combat = false
      `);
      const [combatRow] = (
        await db.execute<{ id: number }>(sql`
          insert into user_cards (user_id, card_id, finish, quantity, combat)
          values (${userId}, ${card.cardId}, ${card.finish}, 3, true) returning id
        `)
      ).rows;
      const copyId = Number(combatRow!.id);
      const quantities = async () =>
        (
          await db.execute<{ combat: boolean; quantity: number; for_trade: number }>(sql`
            select combat, quantity, for_trade from user_cards
            where user_id = ${userId} and card_id = ${card.cardId} order by combat
          `)
        ).rows;
      const recycleCopy = (quantity: number, id = copyId, who = cookie) =>
        app.inject({
          method: 'POST',
          url: '/cards/recycle',
          headers: { cookie: who },
          // `combat` absent : c'est l'exemplaire désigné qui compte, pas la clé envoyée.
          payload: {
            cardId: card.cardId,
            finish: card.finish,
            copyId: id,
            quantity,
            idempotencyKey: randomUUID(),
          },
        });

      expect((await recycleCopy(3)).json().error).toBe('not_enough_duplicates');
      expect((await recycleCopy(2)).statusCode).toBe(200);
      expect(await quantities()).toEqual([
        { combat: false, quantity: 4, for_trade: 0 },
        { combat: true, quantity: 1, for_trade: 0 },
      ]);

      // « Garder pour l'échange » sur la ligne normale : la ligne Combat n'est pas touchée.
      const [normalRow] = (
        await db.execute<{ id: number }>(sql`
          select id from user_cards where user_id = ${userId} and card_id = ${card.cardId} and not combat
        `)
      ).rows;
      const mark = await app.inject({
        method: 'POST',
        url: '/cards/trade-mark',
        headers: { cookie },
        payload: {
          cardId: card.cardId,
          finish: card.finish,
          copyId: Number(normalRow!.id),
          quantity: 2,
        },
      });
      expect(mark.statusCode).toBe(200);
      expect(await quantities()).toEqual([
        { combat: false, quantity: 4, for_trade: 2 },
        { combat: true, quantity: 1, for_trade: 0 },
      ]);

      // L'exemplaire d'un autre joueur : refusé.
      const other = await register({ ...account, username: 'Zelda_64', email: 'zelda@hyrule.fr' });
      expect((await recycleCopy(1, Number(normalRow!.id), other)).json().error).toBe(
        'not_enough_duplicates',
      );
      expect(await quantities()).toEqual([
        { combat: false, quantity: 4, for_trade: 2 },
        { combat: true, quantity: 1, for_trade: 0 },
      ]);
    });

    it('carte liée : éclats liés, jamais des éclats normaux ; doublons marqués pour l’échange intouchables', async () => {
      const cookie = await register();
      const card = (await open(cookie)).json().cards[0];
      const userId = (await me(cookie)).id;
      await db.execute(sql`insert into user_cards (user_id, card_id, finish, is_bound, quantity)
        values (${userId}, ${card.cardId}, 'normal', true, 4)`);
      const recycleOne = (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/cards/recycle',
          headers: { cookie },
          payload: {
            cardId: card.cardId,
            finish: 'normal',
            idempotencyKey: randomUUID(),
            ...payload,
          },
        });
      const bound = (await recycleOne({ isBound: true, quantity: 3 })).json();
      expect(bound).toMatchObject({ copies: 3, shardsGained: 0, boundShardsGained: 3, shards: 0 });
      expect(await me(cookie)).toMatchObject({ shards: 0, boundShards: 3 });
      const ledger = await db.execute(
        sql`select currency, sum(delta)::int s from currency_ledger group by currency`,
      );
      expect(ledger.rows).toEqual([{ currency: 'bound_shards', s: 3 }]);

      // Une carte liée ne se marque jamais pour l'échange.
      await db.execute(sql`update user_cards set quantity = 3 where user_id = ${userId}
        and card_id = ${card.cardId} and is_bound = false`);
      const markBound = await app.inject({
        method: 'POST',
        url: '/cards/trade-mark',
        headers: { cookie },
        payload: { cardId: card.cardId, finish: 'holo', quantity: 1 },
      });
      expect(markBound.statusCode).toBe(409);
      // Carte libre : 2 doublons marqués, plus rien à transformer ; démarqués, ils repartent.
      const mark = (quantity: number) =>
        app.inject({
          method: 'POST',
          url: '/cards/trade-mark',
          headers: { cookie },
          payload: { cardId: card.cardId, finish: card.finish, quantity },
        });
      expect((await mark(3)).statusCode).toBe(409);
      expect((await mark(2)).json()).toEqual({ forTrade: 2, max: 2 });
      expect((await recycleOne({ finish: card.finish, quantity: 1 })).json()).toEqual({
        error: 'not_enough_duplicates',
      });
      await db.execute(sql`update user_cards set locked_quantity = 1, for_trade = 0
        where user_id = ${userId} and card_id = ${card.cardId} and is_bound = false`);
      // Verrouillé (annonce à venir) : un seul doublon transformable sur deux.
      expect((await recycleOne({ finish: card.finish, quantity: 2 })).statusCode).toBe(409);
      expect((await recycleOne({ finish: card.finish, quantity: 1 })).statusCode).toBe(200);
    });

    it('recycle automatiquement les doublons Starter à la révélation si le joueur le veut', async () => {
      const cookie = await register();
      await app.inject({
        method: 'PATCH',
        url: '/me/settings',
        headers: { cookie },
        payload: { autoRecycleStarter: true },
      });
      await open(cookie);
      counter = 0;
      await open(cookie); // 3 Starter en double, recyclés à la révélation
      expect(await me(cookie)).toMatchObject({ shards: 3, autoRecycleStarter: true });
      const dup = (await app.inject({ url: '/collection/duplicates', headers: { cookie } })).json();
      expect(dup).toMatchObject({ copies: 2 });
    });

    it('refuse de recycler le dernier exemplaire ou une carte liée', async () => {
      const cookie = await register();
      const card = (await open(cookie)).json().cards[0];
      const last = await app.inject({
        method: 'POST',
        url: '/cards/recycle',
        headers: { cookie },
        payload: {
          cardId: card.cardId,
          finish: card.finish,
          quantity: 1,
          idempotencyKey: randomUUID(),
        },
      });
      expect(last.json()).toEqual({ error: 'not_enough_duplicates' });
      expect(
        (await app.inject({ url: '/collection/duplicates', headers: { cookie } })).json(),
      ).toMatchObject({ copies: 0, shards: 0, boundShards: 0 });
    });

    it('achète un pack standard en éclats quand le stock est vide (50 éclats)', async () => {
      const cookie = await register();
      for (let i = 0; i < 10; i++) await open(cookie);
      const pay = (shardsWanted: boolean) =>
        app.inject({
          method: 'POST',
          url: '/packs/open',
          headers: { cookie },
          payload: { packTypeId, idempotencyKey: randomUUID(), useShards: shardsWanted },
        });
      expect((await pay(true)).json()).toEqual({ error: 'not_enough_shards' });

      await db.execute(sql`update users set shards = 60`);
      const res = await pay(true);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ packsAvailable: 0, shards: 10 });
      const ledger = await db.execute(sql`select delta, reason from currency_ledger`);
      expect(ledger.rows).toEqual([{ delta: -50, reason: 'pack_purchase' }]);
      const bound = await db.execute(sql`select count(*)::int n from user_cards where is_bound`);
      expect(bound.rows[0]).toEqual({ n: 0 });
    });
  });

  describe('sets et packs thématiques', () => {
    beforeEach(async () => {
      await db.execute(sql`truncate set_cards, sets restart identity cascade`);
      await db.execute(sql`delete from pack_types where code = 'theme-bonus'`);
      // Set « Bonus » : les 6 cartes Bonus du pool de test (ids 13 à 18).
      await db.execute(sql`
        insert into sets (series_id, type, key, name, total) values (1, 'genre', 'bonus', 'Genre Bonus', 6);
        insert into set_cards (set_id, card_id, rarity, draw_idx)
          select 1, id, rarity, row_number() over (order by id) from cards where rarity = 'bonus';
        insert into set_draw_counts values (1, 'bonus', 6);
      `);
    });

    it('liste les sets avec la progression du joueur', async () => {
      const cookie = await register();
      await open(cookie); // 1 carte Bonus
      const list = (await app.inject({ url: '/sets?type=genre', headers: { cookie } })).json();
      expect(list.sets).toEqual([
        { type: 'genre', key: 'bonus', name: 'Genre Bonus', total: 6, owned: 1 },
      ]);

      const summary = (await app.inject({ url: '/sets/summary', headers: { cookie } })).json();
      expect(summary.types).toEqual([{ type: 'genre', sets: 1, started: 1, completed: 0 }]);

      const anonymous = (await app.inject({ url: '/sets?type=genre' })).json();
      expect(anonymous.sets[0].owned).toBe(0);
    });

    it('détaille un set avec les cartes possédées et manquantes', async () => {
      const cookie = await register();
      await open(cookie);
      const detail = (await app.inject({ url: '/sets/genre/bonus', headers: { cookie } })).json();
      expect(detail).toMatchObject({ name: 'Genre Bonus', total: 6, owned: 1, matching: 6 });
      expect(detail.cards.filter((c: { owned: boolean }) => c.owned)).toHaveLength(1);

      const missing = (
        await app.inject({ url: '/sets/genre/bonus?missing=missing', headers: { cookie } })
      ).json();
      expect(missing.matching).toBe(5);
      expect(missing.cards.every((c: { owned: boolean }) => !c.owned)).toBe(true);
      expect((await app.inject({ url: '/sets/genre/inconnu' })).statusCode).toBe(404);
      expect((await app.inject({ url: '/sets?type=pays' })).statusCode).toBe(400);
    });

    it('cherche sans accents ni casse, trie par rareté et filtre le détail d’un set', async () => {
      await db.execute(sql`update games set name = 'Pokémon Émeraude'
        where id = (select game_id from cards where rarity = 'bonus' order by id limit 1)`);
      // Une carte Boss dans le set, pour le tri par rareté.
      await db.execute(sql`insert into set_cards
        select 1, id from cards where rarity = 'boss' order by id limit 1`);
      try {
        const found = (await app.inject({ url: '/sets/search?q=POKEMON emer' })).json();
        expect(found.results).toEqual([
          expect.objectContaining({
            name: 'Pokémon Émeraude',
            rarity: 'bonus',
            sets: [{ type: 'genre', key: 'bonus', name: 'Genre Bonus' }],
          }),
        ]);
        expect((await app.inject({ url: '/sets/search?q=p' })).statusCode).toBe(400);

        const inSet = (await app.inject({ url: '/sets/genre/bonus?q=pokémon' })).json();
        expect(inSet.matching).toBe(1);
        // La progression reste celle du set entier, filtre actif ou non.
        expect(inSet.total).toBe(6);

        const rarest = (await app.inject({ url: '/sets/genre/bonus?sort=rarity' })).json();
        expect(rarest.cards[0].rarity).toBe('boss');
        const commonest = (
          await app.inject({ url: '/sets/genre/bonus?sort=rarity&dir=asc' })
        ).json();
        expect(commonest.cards.at(-1).rarity).toBe('boss');
        const onlyBoss = (await app.inject({ url: '/sets/genre/bonus?rarity=boss' })).json();
        expect(onlyBoss.matching).toBe(1);
        const missing = (await app.inject({ url: '/sets/genre/bonus?show=missing' })).json();
        expect(missing.matching).toBe(7);
      } finally {
        await db.execute(sql`update games set name = 'Jeu bonus 1'
          where id = (select game_id from cards where rarity = 'bonus' order by id limit 1)`);
      }
    });

    it('un pack thématique tire dans son set, en remontant de rareté si besoin', async () => {
      const [themed] = (
        await db.execute<{ id: number }>(sql`
          insert into pack_types (code, name, filter, cost, odds)
          values ('theme-bonus', 'Pack Bonus', '{"set":{"type":"genre","key":"bonus"}}', 100,
                  ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb)
          returning id`)
      ).rows;
      // Pas de copie dans draw_pool : le pack tire dans set_cards (index draw_idx).
      const cookie = await register();
      await db.execute(sql`update users set shards = 150`);
      const res = await open(cookie, randomUUID(), themed!.id);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      // Starter et Combo tirés n'existent pas dans ce pool : on obtient des Bonus.
      expect(body.cards.map((c: { rarity: string }) => c.rarity)).toEqual(Array(5).fill('bonus'));
      expect(body).toMatchObject({ shards: 50, packsAvailable: 10 });
      // Jamais payé en éclats liés (règle JONUM).
      await db.execute(sql`update users set shards = 0, bound_shards = 1000`);
      const bound = await open(cookie, randomUUID(), themed!.id);
      expect(bound.json()).toEqual({ error: 'not_enough_shards' });
    });

    it('audit A3 : la fiche d’un pack de set publie les taux réellement tirés (repli compris)', async () => {
      const [themed] = (
        await db.execute<{ id: number }>(sql`
          insert into pack_types (code, name, filter, cost, odds)
          values ('theme-bonus', 'Pack Bonus', '{"set":{"type":"genre","key":"bonus"}}', 100,
                  ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb)
          returning id`)
      ).rows;
      const body = (await app.inject({ url: `/packs/${themed!.id}` })).json();
      // Le set n'a que des Bonus : toutes les raretés retombent sur Bonus, à 100 %.
      expect(body.odds).toEqual(Array(5).fill({ bonus: 100 }));
      expect(body.missingRarities).toEqual(['starter', 'combo', 'boss', 'final', 'hof']);
    });

    it('boutique : packs par rayon, progression du joueur et « À la une »', async () => {
      await db.execute(sql`insert into pack_types (code, name, filter, cost, odds, category, size)
        values ('genre-bonus', 'Pack Genre Bonus', '{"set":{"type":"genre","key":"bonus"}}', 150,
                ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb, 'genre', 6)`);
      const cookie = await register();
      await open(cookie); // 1 carte Bonus
      try {
        const shop = (await app.inject({ url: '/shop', headers: { cookie } })).json();
        expect(shop.packs).toEqual([
          expect.objectContaining({
            code: 'genre-bonus',
            name: 'Pack Genre Bonus',
            category: 'genre',
            cost: 150,
            size: 6,
            set: { type: 'genre', key: 'bonus', name: 'Genre Bonus', total: 6, owned: 1 },
          }),
        ]);
        expect(shop.featured).toEqual(['genre-bonus']);
        expect(shop.shards).toBe(0);
        expect(shop.extraStandardPackShards).toBe(50);
        const anonymous = (await app.inject({ url: '/shop' })).json();
        expect(anonymous.packs[0].set.owned).toBe(0);
      } finally {
        await db.execute(sql`delete from pack_types where code = 'genre-bonus'`);
      }
    });
  });

  describe('boutique en rotation (01/11, FEATURE_SHOP_ROTATION)', () => {
    beforeEach(async () => {
      await db.execute(sql`truncate set_cards, sets restart identity cascade`);
      await db.execute(sql`
        insert into sets (series_id, type, key, name, total)
          values (${seriesId}, 'genre', 'bonus', 'Genre Bonus', 6)
      `);
      await db.execute(sql`
        insert into set_cards (set_id, card_id, rarity, draw_idx)
        select 1, id, rarity, row_number() over (order by id)
        from cards where rarity = 'bonus'
      `);
      await db.execute(sql`insert into set_draw_counts values (1, 'bonus', 6)`);
    });
    afterEach(async () => {
      await db.execute(sql`
        delete from pack_openings where pack_type_id in (select id from pack_types where code like 'rot-%')
      `);
      await db.execute(sql`delete from pack_types where code like 'rot-%'`);
      await db.execute(
        sql`delete from feature_flags where key in ('FEATURE_SHOP_ROTATION', 'FEATURE_ECONOMY')`,
      );
      await db.execute(sql`delete from economy_config where key = 'shop.rotation'`);
    });
    it('seuls les packs de la semaine et du jour s’achètent, ceux du jour remisés', async () => {
      // Trois packs du même set ; rotation : 1 de la semaine, 1 du jour.
      for (const c of ['rot-a', 'rot-b', 'rot-c']) {
        await db.execute(sql`insert into pack_types (code, name, filter, cost, odds, category, size)
          values (${c}, ${c}, '{"set":{"type":"genre","key":"bonus"}}', 100,
                  ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb, 'genre', 6)`);
      }
      // Réglages d'économie lus quand le lot 2 est ouvert (comme en prod).
      await db.execute(sql`insert into feature_flags (key, enabled)
        values ('FEATURE_SHOP_ROTATION', true), ('FEATURE_ECONOMY', true)
        on conflict (key) do update set enabled = true`);
      await db.execute(sql`insert into economy_config (season_id, key, value)
        values (null, 'shop.rotation', '{"weekly":1,"daily":1,"minDiscount":50,"maxDiscount":50}')`);
      settings.invalidate();
      const cookie = await register();
      await db.execute(sql`update users set shards = 1000`);
      const shop = (await app.inject({ url: '/shop', headers: { cookie } })).json();
      expect(shop.rotation.weekly).toHaveLength(1);
      expect(shop.rotation.daily).toEqual([
        { code: expect.stringMatching(/^rot-/), discount: 50, cost: 50 },
      ]);
      const ids = (
        await db.execute<{ id: number; code: string }>(
          sql`select id, code from pack_types where code like 'rot-%'`,
        )
      ).rows;
      const idOf = (code: string) => ids.find((r) => r.code === code)!.id;
      const daily = shop.rotation.daily[0].code as string;
      const weekly = shop.rotation.weekly[0] as string;
      const other = ids.map((r) => r.code).find((c) => c !== daily && c !== weekly)!;
      expect((await open(cookie, randomUUID(), idOf(other))).json()).toEqual({
        error: 'shop_pack_unavailable',
      });
      expect((await open(cookie, randomUUID(), idOf(daily))).statusCode).toBe(200);
      expect((await open(cookie, randomUUID(), idOf(weekly))).statusCode).toBe(200);
      // Débits : 50 pour le pack du jour (−50 %), 100 pour celui de la semaine (missions à part).
      const { rows: paid } = await db.execute<{ delta: number }>(sql`
        select delta from currency_ledger
        where currency = 'shards' and reason = 'pack_purchase' order by id desc limit 2
      `);
      expect(paid.map((p) => p.delta)).toEqual([-100, -50]);
    });
  });

  describe('modération (phase 6)', () => {
    afterEach(async () => {
      await db.execute(
        sql`truncate reports, card_reviews, moderation_log, blocked_games, game_moderation`,
      );
      await db.execute(
        sql`update games set status = 'eligible', status_reason = null, is_drawable = true`,
      );
    });
    const firstStarter = async () =>
      (
        await db.execute<{ card_id: number; game_id: number }>(
          sql`select id as card_id, game_id from cards where rarity = 'starter' order by id limit 1`,
        )
      ).rows[0]!;
    const report = (cookie: string, gameId: number, reason = 'sexual') =>
      app.inject({
        method: 'POST',
        url: `/games/${gameId}/report`,
        headers: { cookie },
        payload: { reason, comment: 'pas pour un jeu tout public' },
      });
    const admin = async () => {
      const cookie = await register({ ...account, username: 'Modo', email: 'modo@hyrule.fr' });
      await db.execute(sql`update users set role = 'admin' where username = 'Modo'`);
      return `${cookie}; ${await staffCookieByName(db, 'Modo')}`;
    };

    it('signalement : un par joueur, quarantaine automatique au 3e, plus jamais tiré', async () => {
      const { card_id, game_id } = await firstStarter();
      expect((await report('', game_id)).statusCode).toBe(401);
      const players = [
        await register(),
        await register({ ...account, username: 'Zelda', email: 'zelda@hyrule.fr' }),
        await register({ ...account, username: 'Ganon', email: 'ganon@hyrule.fr' }),
      ];
      expect((await report(players[0]!, game_id)).statusCode).toBe(201);
      expect((await report(players[0]!, game_id)).json()).toEqual({ error: 'already_reported' });
      expect((await report(players[0]!, game_id, 'spam')).statusCode).toBe(400);
      expect((await report(players[1]!, game_id, 'cover')).json()).toEqual({
        reported: true,
        quarantined: false,
      });
      expect((await report(players[2]!, game_id)).json()).toEqual({
        reported: true,
        quarantined: true,
      });
      const { rows } = await db.execute(sql`
        select g.status, g.status_reason, gm.decision,
               (select count(*)::int from reports where game_id = g.id and status = 'open') as open
        from games g join game_moderation gm on gm.game_id = g.id where g.id = ${game_id}`);
      expect(rows[0]).toEqual({
        status: 'quarantine',
        status_reason: 'moderation:reports',
        decision: 'quarantine',
        open: 3,
      });
      // Le premier tirage visait cette carte : elle est sautée, sans attendre le calcul de série.
      counter = 0;
      const drawn = (await open(players[0]!)).json().cards;
      expect(drawn.map((c: { cardId: number }) => c.cardId)).not.toContain(card_id);
    });

    it('back-office réservé aux admins ; exclure, valider, masquer la jaquette, journal', async () => {
      const { card_id, game_id } = await firstStarter();
      const player = await register();
      await report(player, game_id, 'cover');
      expect(
        (await app.inject({ url: '/admin/reports', headers: { cookie: player } })).statusCode,
      ).toBe(401);
      const modo = await admin();
      const listed = (
        await app.inject({ url: '/admin/reports', headers: { cookie: modo } })
      ).json();
      expect(listed.games).toEqual([
        expect.objectContaining({
          gameId: game_id,
          count: 1,
          reports: [expect.objectContaining({ reason: 'cover' })],
        }),
      ]);

      const decide = (gameId: number, action: string, reason?: string) =>
        app.inject({
          method: 'POST',
          url: `/admin/games/${gameId}/decision`,
          headers: { cookie: modo },
          payload: { action, reason },
        });
      await db.execute(sql`update games set cover_image_id = 'co1abc' where id = ${game_id}`);
      expect((await decide(game_id, 'hide_cover')).json()).toEqual({
        status: 'eligible',
        coverHidden: true,
      });
      expect((await app.inject({ url: `/cards/${card_id}` })).json().coverUrl).toBeNull();
      expect(
        (await app.inject({ url: '/admin/reports', headers: { cookie: modo } })).json().games,
      ).toEqual([]);

      expect((await decide(game_id, 'quarantine')).json().status).toBe('quarantine');
      const quarantine = (
        await app.inject({ url: '/admin/quarantine', headers: { cookie: modo } })
      ).json();
      // Tri : par nom, par raison, sens inversé ; paramètre inconnu refusé.
      for (const q of ['sort=name', 'sort=reason&dir=desc', 'sort=year']) {
        const r = await app.inject({ url: `/admin/quarantine?${q}`, headers: { cookie: modo } });
        expect(r.statusCode).toBe(200);
      }
      expect(
        (await app.inject({ url: '/admin/quarantine?sort=pirate', headers: { cookie: modo } }))
          .statusCode,
      ).toBe(400);
      expect(quarantine.games.map((g: { gameId: number }) => g.gameId)).toContain(game_id);
      expect((await decide(game_id, 'approve')).json().status).toBe('eligible');

      const other = game_id + 1;
      expect((await decide(other, 'exclude', 'jaquette pornographique')).json().status).toBe(
        'excluded',
      );
      const blocked = await db.execute(
        sql`select reason from blocked_games where game_id = ${other}`,
      );
      expect(blocked.rows).toEqual([{ reason: 'jaquette pornographique' }]);
      expect((await decide(99999, 'approve')).statusCode).toBe(404);

      const log = (await app.inject({ url: '/admin/log', headers: { cookie: modo } })).json();
      expect(log.entries.map((e: { action: string }) => e.action)).toEqual([
        'exclude',
        'approve',
        'quarantine',
        'hide_cover',
      ]);
      expect(log.entries[0]).toMatchObject({ admin: 'Modo', gameId: other });
    });

    it('revue initiale des cartes Boss et plus : progression, « Problème » met en quarantaine', async () => {
      const modo = await admin();
      const summary = async () =>
        (await app.inject({ url: '/admin/summary', headers: { cookie: modo } })).json();
      const before = await summary();
      expect(before.review).toEqual({ total: 3 + 2, done: 0 });
      const page = (await app.inject({ url: '/admin/review', headers: { cookie: modo } })).json();
      expect(page.cards[0].rarity).toBe('final');
      const [first, second] = page.cards as { cardId: number; gameId: number }[];
      const review = (cardId: number, verdict: string) =>
        app.inject({
          method: 'POST',
          url: '/admin/review',
          headers: { cookie: modo },
          payload: { cardId, verdict },
        });
      expect((await review(first!.cardId, 'ok')).statusCode).toBe(200);
      expect((await review(second!.cardId, 'problem')).statusCode).toBe(200);
      const after = await summary();
      // La carte à problème sort de la revue (jeu en quarantaine) : 4 cartes, 1 revue.
      expect(after.review).toEqual({ total: 4, done: 1 });
      expect(after.quarantine).toBe(1);
      const pending = (
        await app.inject({ url: '/admin/review', headers: { cookie: modo } })
      ).json();
      expect(pending.total).toBe(3);
    });
  });

  describe('bêta fermée (phase 7)', () => {
    afterEach(async () => {
      await db.execute(
        sql`truncate invite_codes, feedback, feedback_attachments, feedback_messages, moderation_log`,
      );
      await db.execute(
        sql`update pack_types set odds = ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb`,
      );
    });
    const admin = async () => {
      const cookie = await register({ ...account, username: 'Modo', email: 'modo@hyrule.fr' });
      await db.execute(sql`update users set role = 'admin' where username = 'Modo'`);
      return `${cookie}; ${await staffCookieByName(db, 'Modo')}`;
    };

    it('inscription sur code d’invitation : un usage, insensible à la casse, expiration', async () => {
      const modo = await admin();
      const closed = await buildApp({
        db,
        rateLimit: false,
        cookieSecure: false,
        registrationMode: 'invite',
      });
      try {
        expect((await closed.inject({ url: '/auth/config' })).json()).toEqual({ inviteOnly: true });
        expect((await app.inject({ url: '/auth/config' })).json()).toEqual({ inviteOnly: false });
        const signup = (inviteCode?: string, n = 1) =>
          closed.inject({
            method: 'POST',
            url: '/auth/register',
            payload: { ...account, username: `Beta${n}`, email: `beta${n}@x.fr`, inviteCode },
          });
        expect((await signup()).json()).toEqual({ error: 'invalid_invite' });
        expect((await signup('PIX-FAUX-CODE')).statusCode).toBe(403);

        const created = await app.inject({
          method: 'POST',
          url: '/admin/invites',
          headers: { cookie: modo },
          payload: { maxUses: 1, days: 7, note: 'Julien' },
        });
        expect(created.statusCode).toBe(201);
        const { code } = created.json();
        expect(code).toMatch(/^PIX-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
        expect((await signup(code.toLowerCase(), 1)).statusCode).toBe(201);
        expect((await signup(code, 2)).json()).toEqual({ error: 'invalid_invite' });
        const row = await db.execute(sql`select invite_code, terms_accepted_at is not null as terms
          from users where username = 'Beta1'`);
        expect(row.rows[0]).toEqual({ invite_code: code, terms: true });

        await db.execute(sql`insert into invite_codes (code, max_uses, expires_at)
          values ('PIX-VIEU-XCOD', 5, now() - interval '1 day')`);
        expect((await signup('PIX-VIEU-XCOD', 3)).statusCode).toBe(403);
        const list = (
          await app.inject({ url: '/admin/invites', headers: { cookie: modo } })
        ).json();
        expect(list.invites).toEqual(
          expect.arrayContaining([expect.objectContaining({ code, uses: 1, note: 'Julien' })]),
        );
      } finally {
        await closed.close();
      }
    });

    it('l’inscription exige l’acceptation des CGU', async () => {
      const withoutTerms: Partial<typeof account> = { ...account };
      delete withoutTerms.termsAccepted;
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: withoutTerms,
      });
      expect(res.statusCode).toBe(400);
    });

    it('retours des testeurs, lus et traités dans le back-office', async () => {
      const player = await register();
      const send = (cookie: string) =>
        app.inject({
          method: 'POST',
          url: '/feedback',
          headers: { cookie, 'user-agent': 'Safari iOS' },
          payload: { kind: 'balance', message: 'Trop de Starter', page: '/ouverture' },
        });
      expect((await send('')).statusCode).toBe(401);
      expect((await send(player)).statusCode).toBe(201);
      const modo = await admin();
      expect(
        (await app.inject({ url: '/admin/feedback', headers: { cookie: player } })).statusCode,
      ).toBe(401);
      const list = (await app.inject({ url: '/admin/feedback', headers: { cookie: modo } })).json();
      expect(list.feedback).toEqual([
        expect.objectContaining({
          kind: 'balance',
          message: 'Trop de Starter',
          page: '/ouverture',
          username: 'Link_64',
          status: 'new',
        }),
      ]);
      await app.inject({
        method: 'POST',
        url: `/admin/feedback/${list.feedback[0].id}/done`,
        headers: { cookie: modo },
      });
      const after = (
        await app.inject({ url: '/admin/feedback', headers: { cookie: modo } })
      ).json();
      expect(after.feedback[0].status).toBe('done');
    });

    it('supprime le compte et toutes ses données, avec le mot de passe', async () => {
      const cookie = await register();
      await open(cookie);
      const del = (password: string) =>
        app.inject({ method: 'DELETE', url: '/me', headers: { cookie }, payload: { password } });
      expect((await del('mauvais')).json()).toEqual({ error: 'wrong_password' });
      expect((await del(account.password)).statusCode).toBe(204);
      expect((await app.inject({ url: '/me', headers: { cookie } })).statusCode).toBe(401);
      const left = await db.execute(sql`select
        (select count(*) from users)::int as users,
        (select count(*) from user_cards)::int as cards,
        (select count(*) from pack_openings)::int as openings,
        (select count(*) from sessions)::int as sessions`);
      expect(left.rows[0]).toEqual({ users: 0, cards: 0, openings: 0, sessions: 0 });
    });

    it('tableau de bord : raretés tirées et taux modifiables (journalisés)', async () => {
      const cookie = await register();
      await open(cookie);
      const modo = await admin();
      const stats = (await app.inject({ url: '/admin/stats', headers: { cookie: modo } })).json();
      expect(stats.players).toMatchObject({ total: 2, active7: 1 });
      expect(stats.cardsDrawn30).toBe(5);
      expect(stats.rarities.find((r: { rarity: string }) => r.rarity === 'starter')).toMatchObject({
        drawn: 3,
        observed: 0.6,
      });
      expect(stats.packsPerDay).toHaveLength(14);

      const bad = DEFAULT_PACK_ODDS.map((s, i) => (i === 0 ? { ...s, starter: 10 } : s));
      const put = (odds: object) =>
        app.inject({ method: 'PUT', url: '/admin/odds', headers: { cookie: modo }, payload: odds });
      expect((await put(bad)).statusCode).toBe(400);
      const next = DEFAULT_PACK_ODDS.map((s, i) =>
        i === 0 ? { starter: 60, bonus: 30, combo: 10 } : s,
      );
      expect((await put(next)).statusCode).toBe(200);
      const packs = (await app.inject({ url: '/packs' })).json().packs;
      expect(packs.find((p: { code: string }) => p.code === 'standard').odds[0]).toEqual({
        starter: 60,
        bonus: 30,
        combo: 10,
      });
      const log = (await app.inject({ url: '/admin/log', headers: { cookie: modo } })).json();
      expect(log.entries[0]).toMatchObject({ action: 'odds', admin: 'Modo' });
    });
  });

  describe('animations : réglages et annonces Hall of Fame', () => {
    it('enregistre l’option « Animations réduites » dans le profil', async () => {
      const cookie = await register();
      expect(await me(cookie)).toMatchObject({ reducedMotion: false, hofSeen: false });
      const res = await app.inject({
        method: 'PATCH',
        url: '/me/settings',
        headers: { cookie },
        payload: { reducedMotion: true },
      });
      expect(res.json()).toEqual({ reducedMotion: true });
      expect((await me(cookie)).reducedMotion).toBe(true);
      const bad = await app.inject({
        method: 'PATCH',
        url: '/me/settings',
        headers: { cookie },
        payload: { reducedMotion: 'oui' },
      });
      expect(bad.statusCode).toBe(400);
    });

    it('mémorise tri et filtres de chaque liste, et les réinitialise', async () => {
      const cookie = await register();
      expect((await me(cookie)).preferences).toEqual({});
      const codex = { sort: 'rarity', rarity: ['boss', 'final'], finish: ['holo'], dupes: true };
      const saved = await app.inject({
        method: 'PUT',
        url: '/me/preferences/lists/codex',
        headers: { cookie },
        payload: codex,
      });
      expect(saved.statusCode).toBe(200);
      await app.inject({
        method: 'PUT',
        url: '/me/preferences/lists/setDetail',
        headers: { cookie },
        payload: { sort: 'name', show: 'missing' },
      });
      await app.inject({
        method: 'PATCH',
        url: '/me/preferences',
        headers: { cookie },
        payload: { sidebarCollapsed: true },
      });
      expect((await me(cookie)).preferences).toEqual({
        lists: { codex, setDetail: { sort: 'name', show: 'missing' } },
        sidebarCollapsed: true,
      });

      const reset = await app.inject({
        method: 'DELETE',
        url: '/me/preferences/lists/codex',
        headers: { cookie },
      });
      expect(reset.statusCode).toBe(204);
      expect((await me(cookie)).preferences).toEqual({
        lists: { setDetail: { sort: 'name', show: 'missing' } },
        sidebarCollapsed: true,
      });

      for (const [url, payload] of [
        ['/me/preferences/lists/codex', { finish: ['ultra'] }],
        ['/me/preferences/lists/codex', { inconnu: 1 }],
        ['/me/preferences/lists/pirate', { sort: 'name' }],
      ] as const) {
        const res = await app.inject({ method: 'PUT', url, headers: { cookie }, payload });
        expect(res.statusCode).toBe(400);
      }
    });

    it('retient le premier Hall of Fame vu, une seule fois', async () => {
      const cookie = await register();
      const first = (
        await app.inject({ method: 'POST', url: '/me/hof-seen', headers: { cookie } })
      ).json();
      const again = (
        await app.inject({ method: 'POST', url: '/me/hof-seen', headers: { cookie } })
      ).json();
      expect(first.firstHofSeenAt).toBeTruthy();
      expect(again.firstHofSeenAt).toBe(first.firstHofSeenAt);
      expect((await me(cookie)).hofSeen).toBe(true);
    });

    it('annonce chaque Hall of Fame tiré (card_drop_hof)', async () => {
      await db.execute(sql`delete from pack_types where code = 'only-hof'`);
      await db.execute(sql`insert into games (id, name, slug) values (900, 'Starfall Odyssey', 'starfall')
        on conflict (id) do nothing`);
      const [card] = (
        await db.execute<{ id: number }>(sql`
          insert into cards (series_id, game_id, number, rarity, score_at_print, atk, def, hp, spd, family)
          values (1, 900, 900, 'hof', 999, 99, 99, 99, 12, 'rpg')
          on conflict (series_id, game_id) do update set rarity = 'hof'
          returning id`)
      ).rows;
      const [type] = (
        await db.execute<{ id: number }>(sql`
          insert into pack_types (code, name, cost, odds)
          values ('only-hof', 'Pack test', 100, ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb) returning id`)
      ).rows;
      // Un seul Hall of Fame et 4 Starter : le pack contient exactement ce Hall of Fame.
      await db.execute(sql`insert into draw_pool values (${type!.id}, 'hof', 1, ${card!.id})`);
      await db.execute(sql`insert into draw_pool select ${type!.id}, 'starter', idx, card_id from draw_pool
        where pack_type_id = ${packTypeId} and rarity = 'starter'`);
      await db.execute(
        sql`insert into draw_pool_counts values (${type!.id}, 'hof', 1), (${type!.id}, 'starter', 12)`,
      );

      const cookie = await register();
      await db.execute(sql`update users set shards = 100`);
      rng = (max) => (max === 10_000 ? 9_999 : counter++ % max);
      const opened = await app.inject({
        method: 'POST',
        url: '/packs/open',
        headers: { cookie },
        payload: { packTypeId: type!.id, idempotencyKey: randomUUID() },
      });
      expect(opened.statusCode).toBe(200);
      // Rien n'est annoncé tant que la carte n'est pas révélée (règle anti-fuite).
      expect((await app.inject({ url: '/drops/hof' })).json().drops).toEqual([]);
      await app.inject({
        method: 'POST',
        url: `/packs/openings/${opened.json().openingId}/reveal-all`,
        headers: { cookie },
      });

      const drops = (await app.inject({ url: '/drops/hof' })).json().drops;
      expect(drops).toEqual([
        expect.objectContaining({
          username: 'Link_64',
          cardId: card!.id,
          name: 'Starfall Odyssey',
        }),
      ]);
      const later = (
        await app.inject({ url: `/drops/hof?since=${encodeURIComponent(drops[0].createdAt)}` })
      ).json();
      expect(later.drops).toEqual([]);
      expect((await app.inject({ url: '/drops/hof?since=hier' })).statusCode).toBe(400);
    });
  });

  describe('anti-fuite : révélation côté serveur', () => {
    const rawOpen = (cookie: string, key = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: '/packs/open',
        headers: { cookie },
        payload: { packTypeId, idempotencyKey: key },
      });
    const reveal = (cookie: string, id: number, index: number) =>
      app.inject({
        method: 'POST',
        url: `/packs/openings/${id}/reveal`,
        headers: { cookie },
        payload: { index },
      });

    it('l’ouverture ne renvoie ni rareté ni finition, seulement le nombre de cartes', async () => {
      const cookie = await register();
      const res = await rawOpen(cookie);
      const body = res.json();
      expect(body).toMatchObject({ total: 5, revealedCount: 0, revealed: [] });
      expect(body).not.toHaveProperty('cards');
      expect(res.body).not.toMatch(/rarity|finish|starter|bonus|combo|boss|holo|fullart|cardId/i);
    });

    it('ne rend pas un tirage visible dans le Codex avant sa révélation', async () => {
      const cookie = await register();
      const { openingId } = (await rawOpen(cookie)).json();
      const before = await app.inject({ url: '/collection', headers: { cookie } });
      expect(before.json()).toMatchObject({ total: 0, cards: [] });

      const first = await reveal(cookie, openingId, 0);
      const after = await app.inject({ url: '/collection', headers: { cookie } });
      expect(after.json()).toMatchObject({ total: 1 });
      expect(after.json().cards[0]).toMatchObject({
        cardId: first.json().card.cardId,
        finish: first.json().card.finish,
      });
    });

    it('révèle dans l’ordre, la plus rare en dernier, sans saut en avant', async () => {
      const cookie = await register();
      const { openingId } = (await rawOpen(cookie)).json();
      expect((await reveal(cookie, openingId, 2)).json()).toEqual({ error: 'reveal_out_of_order' });
      const rarities: string[] = [];
      for (let i = 0; i < 5; i++) {
        const r = (await reveal(cookie, openingId, i)).json();
        expect(r).toMatchObject({ index: i, total: 5 });
        rarities.push(r.card.rarity);
      }
      expect(rarities).toEqual(['starter', 'starter', 'starter', 'bonus', 'combo']);
      // Re-révéler une carte déjà vue est permis (idempotent).
      expect((await reveal(cookie, openingId, 0)).json().card.rarity).toBe('starter');
      expect((await reveal(cookie, openingId, 5)).statusCode).toBe(404);
    });

    it('un rechargement reprend les cartes déjà révélées, pas les suivantes', async () => {
      const cookie = await register();
      const key = randomUUID();
      const { openingId } = (await rawOpen(cookie, key)).json();
      await reveal(cookie, openingId, 0);
      await reveal(cookie, openingId, 1);
      const replay = (await rawOpen(cookie, key)).json();
      expect(replay).toMatchObject({ replayed: true, total: 5, revealedCount: 2 });
      expect(replay.revealed).toHaveLength(2);
    });

    it('liste les tirages à révéler, sans rien dévoiler des cartes cachées', async () => {
      const cookie = await register();
      const key = randomUUID();
      const first = (await rawOpen(cookie, key)).json();
      const second = (await rawOpen(cookie)).json();
      await reveal(cookie, first.openingId, 0);
      // Même clé d'idempotence : aucun second tirage, aucun pack débité en plus.
      expect((await rawOpen(cookie, key)).json()).toMatchObject({
        openingId: first.openingId,
        replayed: true,
      });

      const pending = await app.inject({ url: '/openings/pending', headers: { cookie } });
      expect(pending.statusCode).toBe(200);
      const { openings } = pending.json();
      expect(openings.map((o: { openingId: number }) => o.openingId)).toEqual([
        first.openingId,
        second.openingId,
      ]);
      expect(openings[0]).toMatchObject({
        total: 5,
        revealedCount: 1,
        packName: expect.any(String),
      });
      expect(openings[0].revealed).toHaveLength(1);
      expect(openings[1].revealed).toEqual([]);
      // Rien sur les cartes non révélées : ni rareté, ni finition, ni identifiant.
      const hidden = JSON.stringify({ ...openings[1], packName: '' });
      expect(hidden).not.toMatch(/rarity|finish|cardId|starter|bonus|combo|holo/i);

      const one = await app.inject({
        url: `/packs/openings/${first.openingId}`,
        headers: { cookie },
      });
      expect(one.json()).toMatchObject({ openingId: first.openingId, revealedCount: 1 });

      // Tout révélé : l'ouverture quitte la liste, ses cartes sont au classeur.
      await app.inject({
        method: 'POST',
        url: `/packs/openings/${first.openingId}/reveal-all`,
        headers: { cookie },
      });
      const after = (await app.inject({ url: '/openings/pending', headers: { cookie } })).json();
      expect(after.openings.map((o: { openingId: number }) => o.openingId)).toEqual([
        second.openingId,
      ]);
      const other = await register({ ...account, username: 'Ganon', email: 'ganon@hyrule.fr' });
      expect(
        (
          await app.inject({
            url: `/packs/openings/${first.openingId}`,
            headers: { cookie: other },
          })
        ).statusCode,
      ).toBe(404);
    });

    it('n’ouvre pas les cartes d’un autre joueur', async () => {
      const cookie = await register();
      const { openingId } = (await rawOpen(cookie)).json();
      const other = await register({ ...account, username: 'Zelda', email: 'zelda@hyrule.fr' });
      expect((await reveal(other, openingId, 0)).statusCode).toBe(404);
    });
  });

  describe('finitions et éditions', () => {
    const openType = (cookie: string, id: number) => open(cookie, randomUUID(), id);

    async function packType(code: string, finishOdds: object, bindsCards: boolean) {
      await db.execute(sql`delete from pack_types where code = ${code}`);
      const [t] = (
        await db.execute<{ id: number }>(sql`
          insert into pack_types (code, name, cost, odds, finish_odds, binds_cards)
          values (${code}, ${code}, 100, ${JSON.stringify(DEFAULT_PACK_ODDS)}::jsonb,
                  ${JSON.stringify(finishOdds)}::jsonb, ${bindsCards})
          returning id`)
      ).rows;
      await db.execute(sql`insert into draw_pool select ${t!.id}, rarity, idx, card_id from draw_pool
        where pack_type_id = ${packTypeId}`);
      await db.execute(sql`insert into draw_pool_counts select ${t!.id}, rarity, n from draw_pool_counts
        where pack_type_id = ${packTypeId}`);
      return t!.id;
    }

    it('tire les finitions avec les taux du type de pack', async () => {
      const cookie = await register();
      await db.execute(sql`update users set shards = 1000`);
      // Le hasard renvoie 0 : avec ces taux, toutes les cartes sortent en holo.
      const allHolo = await packType('test-holo', { holo: 1, fullart: 0 }, false);
      const res = (await openType(cookie, allHolo)).json();
      expect(res.cards.map((c: { finish: string }) => c.finish)).toEqual(Array(5).fill('holo'));
      const none = await packType('test-normal', { holo: 0, fullart: 0 }, false);
      const res2 = (await openType(cookie, none)).json();
      expect(res2.cards.map((c: { finish: string }) => c.finish)).toEqual(Array(5).fill('normal'));
      const packs = (await app.inject({ url: '/packs' })).json().packs;
      expect(packs.find((p: { code: string }) => p.code === 'standard').finishOdds).toEqual({
        holo: 0.05,
        fullart: 0.01,
      });
    });

    it('un pack qui lie ses cartes les lie toutes, quelle que soit la finition (JONUM)', async () => {
      const cookie = await register();
      await db.execute(sql`update users set shards = 1000`);
      const bound = await packType('test-vip', { holo: 1, fullart: 0 }, true);
      await openType(cookie, bound);
      const rows = await db.execute(
        sql`select bool_and(is_bound) b, count(*)::int n from user_cards`,
      );
      expect(rows.rows[0]).toEqual({ b: true, n: 5 });
      // Doublons liés : ils ne donnent que des éclats liés (règle JONUM).
      counter = 0;
      await openType(cookie, bound);
      const dup = (await app.inject({ url: '/collection/duplicates', headers: { cookie } })).json();
      expect(dup.shards).toBe(0);
      expect(dup.items.every((i: { currency: string }) => i.currency === 'bound_shards')).toBe(
        true,
      );
    });

    it('une Édition Arène est toujours liée et rattachée à un événement', async () => {
      const cookie = await register();
      const card = (await open(cookie)).json().cards[0];
      await db.execute(sql`delete from events where code = 'worlds-2026'`);
      const [ev] = (
        await db.execute<{ id: number }>(sql`
          insert into events (code, name, starts_at, ends_at)
          values ('worlds-2026', 'Worlds 2026', now(), now() + interval '7 days') returning id`)
      ).rows;
      await expect(
        db.execute(sql`insert into user_cards (user_id, card_id, finish, is_bound, event_id)
          values (1, ${card.cardId}, 'arena', false, ${ev!.id})`),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`insert into user_cards (user_id, card_id, finish, is_bound)
          values (1, ${card.cardId}, 'arena', true)`),
      ).rejects.toThrow();
      await db.execute(sql`insert into user_cards (user_id, card_id, finish, is_bound, event_id, quantity)
        values (1, ${card.cardId}, 'arena', true, ${ev!.id}, 3)`);
      const [league] = (
        await db.execute<{ id: number }>(sql`
          insert into events (code, name, starts_at, ends_at)
          values ('league-2026', 'League 2026', now(), now() + interval '7 days') returning id`)
      ).rows;
      await db.execute(sql`insert into user_cards (user_id, card_id, finish, is_bound, event_id)
        values (1, ${card.cardId}, 'arena', true, ${league!.id})`);

      // Jamais recyclable, même en plusieurs exemplaires.
      const dup = (await app.inject({ url: '/collection/duplicates', headers: { cookie } })).json();
      expect(dup.copies).toBe(0);
      const recycle = await app.inject({
        method: 'POST',
        url: '/cards/recycle',
        headers: { cookie },
        payload: {
          cardId: card.cardId,
          finish: 'arena',
          isBound: true,
          quantity: 1,
          idempotencyKey: randomUUID(),
        },
      });
      expect(recycle.statusCode).toBe(409);

      // Filtre « Finition / Édition » du classeur : une carte, une vignette Arène (les deux
      // événements regroupés dans l'édition Arène), avec le nom d'un des événements.
      const arena = (
        await app.inject({ url: '/collection?finish=arena&view=full', headers: { cookie } })
      ).json();
      expect(arena.total).toBe(1);
      expect(arena.cards).toHaveLength(1);
      expect(arena.cards[0]).toMatchObject({ copyEdition: 'arena', quantity: 4 });
      expect(['Worlds 2026', 'League 2026']).toContain(arena.cards[0].eventName);
      const detail = (
        await app.inject({ url: `/cards/${card.cardId}`, headers: { cookie } })
      ).json();
      expect(detail.owned.map((o: { finish: string }) => o.finish)).toContain('arena');
      expect(detail.owned).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            copyId: expect.any(Number),
            finish: 'arena',
            eventName: 'Worlds 2026',
            firstObtainedAt: expect.any(String),
          }),
        ]),
      );
    });
  });

  describe('collection', () => {
    it('liste, filtre et pagine les cartes du joueur seulement', async () => {
      const cookie = await register();
      await open(cookie);
      await open(cookie);
      const other = await register({ ...account, username: 'Zelda', email: 'zelda@hyrule.fr' });
      await open(other);

      const all = (await app.inject({ url: '/collection?pageSize=4', headers: { cookie } })).json();
      expect(all.total).toBe(10);
      expect(all.cards).toHaveLength(4);
      expect(all.cards[0]).toHaveProperty('rarityLabel');

      const combos = (
        await app.inject({ url: '/collection?rarity=combo', headers: { cookie } })
      ).json();
      expect(combos.total).toBe(2);
      expect(combos.cards.every((c: { rarity: string }) => c.rarity === 'combo')).toBe(true);

      const byRarity = (
        await app.inject({ url: '/collection?sort=rarity', headers: { cookie } })
      ).json();
      expect(byRarity.cards[0].rarity).toBe('combo');

      // Comme dans l'URL du Codex : une valeur inconnue est ignorée, pas une erreur.
      const unknown = await app.inject({
        url: '/collection?rarity=legendaire',
        headers: { cookie },
      });
      expect(unknown.json().total).toBe(10);
    });

    it('combine raretés multiples, doublons, tri par exemplaires et sens du tri', async () => {
      const cookie = await register();
      const { rows } = await db.execute<{ id: number; rarity: string }>(
        sql`select id, rarity from cards order by id limit 6`,
      );
      const userId = (await me(cookie)).id;
      // 3 exemplaires d'une Starter, 2 d'une Bonus, 1 des autres.
      for (const [i, c] of rows.entries()) {
        await db.execute(sql`insert into user_cards (user_id, card_id, quantity)
          values (${userId}, ${c.id}, ${i === 0 ? 3 : i === 1 ? 2 : 1})`);
      }
      const get = async (q: string) =>
        (await app.inject({ url: `/collection?${q}`, headers: { cookie } })).json();

      const dupes = await get('dupes=1');
      expect(dupes.total).toBe(2);
      const byCopies = await get('dupes=1&sort=copies');
      expect(byCopies.cards.map((c: { quantity: number }) => c.quantity)).toEqual([3, 2]);
      const fewest = await get('dupes=1&sort=copies&dir=asc');
      expect(fewest.cards.map((c: { quantity: number }) => c.quantity)).toEqual([2, 3]);

      const rarities = [...new Set(rows.map((r) => r.rarity))].slice(0, 2);
      const multi = await get(`rarity=${rarities.join(',')}`);
      expect(multi.total).toBe(rows.filter((r) => rarities.includes(r.rarity)).length);
      const both = await get(`rarity=${rows[0]!.rarity}&dupes=1`);
      expect(both.cards.every((c: { rarity: string; quantity: number }) => c.quantity > 1)).toBe(
        true,
      );
    });
  });
});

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
 * Bourse d'échange (`FEATURE_TRADE_BOARD`, 06/12) : cherchées (liste de souhaits) contre
 * doublons marqués, correspondances par joueur, profils fermés, blocages et bannis exclus,
 * proposition préremplie acceptée par la route des échanges.
 */
describe.skipIf(!url)('Bourse d’échange (intégration, FEATURE_TRADE_BOARD)', () => {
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
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_TRADES', true), ('FEATURE_TRADE_BOARD', true)`,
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
  const wish = (userId: number, cardId: number) =>
    db.execute(sql`insert into wishlist (user_id, card_id) values (${userId}, ${cardId})`);
  const mark = (userId: number, cardId: number, n: number) =>
    db.execute(
      sql`update user_cards set for_trade = ${n} where user_id = ${userId} and card_id = ${cardId}`,
    );

  it('met en face cherchées et proposées, exclut profils fermés, blocages et bannis', async () => {
    const [x, y, z] = [ids[12]!, ids[13]!, ids[14]!];
    const alice = await player('alice', [[y, 2]]);
    const bruno = await player('bruno', [[x, 3]]);
    const carla = await player('carla', [[x, 2]]);
    const dan = await player('dan', [[x, 2]]);
    const eve = await player('eve', [[x, 2]]);
    const fred = await player('fred', [[z, 2]]);
    await wish(alice.id, x);
    await wish(bruno.id, y);
    await wish(fred.id, y);
    for (const p of [bruno, carla, dan, eve]) await mark(p.id, x, 1);
    await mark(fred.id, z, 1);
    // Carla : profil privé ; Dan : m'a bloquée ; Eve : bannie.
    await db.execute(
      sql`insert into user_profiles (user_id, privacy) values (${carla.id}, 'private')`,
    );
    await db.execute(
      sql`insert into user_blocks (blocker, blocked) values (${dan.id}, ${alice.id})`,
    );
    await db.execute(sql`update users set banned_at = ${now} where id = ${eve.id}`);

    const res = await call(alice.cookie, 'GET', '/trades/board');
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.wished).toBe(1);
    expect(b.marked).toBe(0);
    // Bruno d'abord (échange possible dans les deux sens), puis Fred (il cherche seulement).
    expect(b.matches.map((m: { username: string }) => m.username)).toEqual(['bruno', 'fred']);
    const m = b.matches[0];
    expect(m.mutual).toBe(true);
    expect(m.theyHave.map((c: { copyId: number }) => c.copyId)).toEqual([
      await copyOf(bruno.id, x),
    ]);
    expect(m.theyWant.map((c: { copyId: number }) => c.copyId)).toEqual([
      await copyOf(alice.id, y),
    ]);
    expect(b.matches[1].mutual).toBe(false);
    // Proposées : x par Bruno seulement (Carla, Dan, Eve exclus), z par Fred.
    const offerX = b.offers.find((o: { card: { cardId: number } }) => o.card.cardId === x);
    expect(offerX.players.map((p: { username: string }) => p.username)).toEqual(['bruno']);
    expect(offerX.count).toBe(1);
    // Cherchées : y par Bruno et Fred, et j'en ai un doublon.
    const wantY = b.wants.find((w: { card: { cardId: number } }) => w.card.cardId === y);
    expect(wantY.count).toBe(2);
    expect(wantY.mine.copyId).toBe(await copyOf(alice.id, y));

    // Le bouton « Proposer » : la proposition préremplie passe les règles des échanges.
    const t = await call(alice.cookie, 'POST', '/trades', {
      to: 'bruno',
      give: m.theyWant.map((c: { copyId: number }) => c.copyId),
      take: m.theyHave.map((c: { copyId: number }) => c.copyId),
    });
    expect(t.statusCode).toBe(201);
  });

  it('ne propose jamais le dernier exemplaire ni un exemplaire engagé', async () => {
    const x = ids[12]!;
    const alice = await player('alice');
    const bruno = await player('bruno', [[x, 2]]);
    await wish(alice.id, x);
    await db.execute(
      sql`update user_cards set for_trade = 0, locked_quantity = 1 where user_id = ${bruno.id}`,
    );
    const b = (await call(alice.cookie, 'GET', '/trades/board')).json();
    expect(b.offers).toEqual([]);
    expect(b.matches).toEqual([]);
  });

  it('ne montre la liste de souhaits que des joueurs qui gardent un doublon pour l’échange', async () => {
    const y = ids[13]!;
    const alice = await player('alice', [[y, 2]]);
    const gus = await player('gus');
    await wish(gus.id, y);
    let b = (await call(alice.cookie, 'GET', '/trades/board')).json();
    expect(b.wants).toEqual([]);
    expect(b.matches).toEqual([]);
    // Gus garde un doublon pour l'échange : sa liste devient visible.
    await db.execute(
      sql`insert into user_cards (user_id, card_id, quantity, for_trade) values (${gus.id}, ${ids[0]!}, 2, 1)`,
    );
    b = (await call(alice.cookie, 'GET', '/trades/board')).json();
    expect(b.wants.map((w: { card: { cardId: number } }) => w.card.cardId)).toEqual([y]);
    expect(b.matches.map((m: { username: string }) => m.username)).toEqual(['gus']);
  });

  it('fermée sans FEATURE_TRADE_BOARD', async () => {
    await db.execute(
      sql`update feature_flags set enabled = false where key = 'FEATURE_TRADE_BOARD'`,
    );
    const alice = await player('alice');
    expect((await call(alice.cookie, 'GET', '/trades/board')).statusCode).toBe(404);
  });
});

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
import { protectNames, translateGames } from '@pixpedia/db';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Traductions (lot 9, §24) : traduction des descriptions (traducteur simulé), noms protégés,
 * pas de retraduction inutile, correction manuelle jamais écrasée, affichage sur la fiche.
 */
describe.skipIf(!url)('Traductions (intégration)', () => {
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
    await db.execute(sql`truncate users, feature_flags, economy_config restart identity cascade`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_TRANSLATION', true)`,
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

  /** Faux LibreTranslate : préfixe « FR: » et compte les appels. */
  let calls = 0;
  const fake = (async (_u: string, init: { body: string }) => {
    calls++;
    const { q } = JSON.parse(init.body) as { q: string };
    return Response.json({ translatedText: `FR: ${q}` });
  }) as unknown as typeof fetch;
  const run = (o: Partial<Parameters<typeof translateGames>[1]> = {}) =>
    translateGames(db, { url: 'http://lt', scope: 'tradable', limit: 100, fetch: fake, ...o });

  it('traduit une fois, protège le nom, garde les corrections manuelles', async () => {
    await db.execute(sql`delete from game_translations`);
    await db.execute(sql`update games set summary = null`);
    await db.execute(
      sql`update games set summary = name || ' is a great game. Play ' || name || '!' where id in (501, 1)`,
    );
    calls = 0;
    const r = await run();
    expect(r).toMatchObject({ games: 2, translated: 2 });
    const { rows } = await db.execute<{ summary: string }>(
      sql`select summary from game_translations where game_id = 501`,
    );
    // Le nom (« hof 1 ») est remis tel quel, jamais envoyé au traducteur.
    expect(rows[0]!.summary).toBe('FR: hof 1 is a great game. Play hof 1!');
    expect((await run()).games).toBe(0);
    expect(calls).toBe(2);

    // Correction manuelle : jamais écrasée ; si l'anglais change, elle est « à revoir ».
    const admin = await player('Admin');
    await db.execute(sql`update users set role = 'admin' where id = ${admin.id}`);
    admin.cookie = `${admin.cookie}; ${await staffCookie(db, admin.id)}`;
    expect(
      (
        await call(admin.cookie, 'PUT', '/admin/translations/501', {
          summary: 'Un grand jeu, corrigé à la main.',
        })
      ).statusCode,
    ).toBe(200);
    await db.execute(sql`update games set summary = 'A new English text.' where id = 501`);
    expect(await run()).toMatchObject({ games: 1, translated: 0, review: 1 });
    const list = (await call(admin.cookie, 'GET', '/admin/translations?review=true')).json();
    expect(list.games).toMatchObject([
      { gameId: 501, fr: 'Un grand jeu, corrigé à la main.', needsReview: true },
    ]);

    // Fiche : le français s'il existe, sinon l'anglais signalé.
    const p = await player('Paul');
    const card = (await call(p.cookie, 'GET', '/cards/501')).json();
    expect(card).toMatchObject({ summary: 'Un grand jeu, corrigé à la main.', summaryLang: 'fr' });
    await db.execute(sql`delete from game_translations where game_id = 1`);
    expect((await call(p.cookie, 'GET', '/cards/1')).json().summaryLang).toBe('en');
  });

  it('bouton « relancer » : une demande au worker, jamais deux en même temps', async () => {
    await db.execute(sql`truncate admin_job_requests restart identity`);
    const admin = await player('Relance');
    await db.execute(sql`update users set role = 'admin' where id = ${admin.id}`);
    const cookie = await staffCookie(db, admin.id);
    const first = await call(cookie, 'POST', '/admin/translations/run');
    expect(first.json()).toEqual({ id: 1 });
    expect((await call(cookie, 'POST', '/admin/translations/run')).json()).toEqual({
      error: 'translation_running',
    });
    const runs = (await call(cookie, 'GET', '/admin/translations/runs')).json();
    expect(runs.requests).toMatchObject([
      { kind: 'job', params: { name: 'translate' }, status: 'pending', by: 'Relance' },
    ]);
    // Une fois finie, on peut relancer.
    await db.execute(sql`update admin_job_requests set status = 'done'`);
    expect((await call(cookie, 'POST', '/admin/translations/run')).statusCode).toBe(200);
    // Session joueur seule : refusé.
    expect((await call(admin.cookie, 'POST', '/admin/translations/run')).statusCode).toBe(401);
  });

  it('noms protégés : plusieurs occurrences, les plus longs d’abord', () => {
    const p = protectNames('Fallout 3 follows Fallout. Fallout 3 rocks.', ['Fallout', 'Fallout 3']);
    expect(p.text).toBe('ZQX0Q follows ZQX1Q. ZQX0Q rocks.');
    expect(p.restore('FR ZQX0Q / ZQX1Q')).toBe('FR Fallout 3 / Fallout');
  });
});

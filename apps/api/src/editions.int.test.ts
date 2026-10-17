import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  drawPool,
  drawPoolCounts,
  games,
  packTypes,
  series,
  type Db,
} from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS, perCardSlots } from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';

const url = process.env.TEST_DATABASE_URL;

/**
 * Éditions des exemplaires (spec §3.3 bis) : la carte 1 a un remake (jeu 2, très voté) ; le
 * tirage choisit l'édition en proportion des votes et la révélation la garde sur l'exemplaire.
 */
describe.skipIf(!url)('Éditions des exemplaires (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let counter = 0;
  /** Rareté : toujours Starter. Édition (1 001 poids) : le remake. Cartes : à la suite. */
  const rng = (max: number) => (max === 10_000 ? 0 : max === 1001 ? 500 : counter++ % max);

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, events, draw_pool, draw_pool_counts, pack_types, cards, series, games restart identity cascade`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    const [type] = await db
      .insert(packTypes)
      .values({ code: 'standard', name: 'Pack standard', odds: perCardSlots({ starter: 100 }) })
      .returning();
    for (let id = 1; id <= 6; id++) {
      await db.insert(games).values({
        id,
        name: id === 2 ? 'Original Remake' : `Jeu ${id}`,
        slug: `jeu-${id}`,
        firstReleaseDate: new Date(id === 2 ? '2019-01-25' : '1998-01-21'),
        totalRatingCount: id === 2 ? 1000 : 1,
        editionParentId: id === 2 ? 1 : null,
        editionKind: id === 2 ? 'remake' : 'original',
        status: id === 2 ? 'eligible' : 'eligible',
      });
      if (id === 2) continue;
      const [card] = await db
        .insert(cards)
        .values({
          seriesId: s!.id,
          gameId: id,
          number: id,
          rarity: 'starter',
          scoreAtPrint: 0,
          atk: 50,
          def: 50,
          hp: 50,
          spd: 50,
          family: 'action',
        })
        .returning();
      await db.insert(drawPool).values({
        packTypeId: type!.id,
        rarity: 'starter',
        idx: id === 1 ? 1 : id - 1,
        cardId: card!.id,
      });
    }
    await db.insert(drawPoolCounts).values({ packTypeId: type!.id, rarity: 'starter', n: 5 });
    app = await buildApp({ db, rateLimit: false, cookieSecure: false, randomInt: rng });
  });

  afterAll(async () => {
    await settleAchievements();
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await settleAchievements();
    await db.execute(sql`truncate users restart identity cascade`);
    counter = 0;
  });

  async function register(): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Collection',
        email: 'c@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const cookie = res.cookies.find((c) => c.name === 'pixpedia_session')!;
    return `${cookie.name}=${cookie.value}`;
  }

  async function openAndReveal(cookie: string) {
    const opened = await app.inject({
      method: 'POST',
      url: '/packs/open',
      headers: { cookie },
      payload: { packTypeId: 1, idempotencyKey: randomUUID() },
    });
    expect(opened.statusCode).toBe(200);
    const all = await app.inject({
      method: 'POST',
      url: `/packs/openings/${opened.json().openingId}/reveal-all`,
      headers: { cookie },
    });
    return all.json<{
      cards: {
        gameId: number;
        year: number;
        edition: { kind: string; year: number; originalYear: number } | null;
      }[];
    }>().cards;
  }

  it('tire l’édition, l’affiche à la révélation et la garde sur l’exemplaire', async () => {
    const cookie = await register();
    const revealed = await openAndReveal(cookie);
    const original = revealed.find((c) => c.gameId === 1)!;
    expect(original.edition).toMatchObject({ kind: 'remake', year: 2019, originalYear: 1998 });
    expect(original.year).toBe(2019);
    expect(revealed.filter((c) => c.gameId !== 1).every((c) => c.edition === null)).toBe(true);

    const { rows } = await db.execute<{ quantity: number; editions: number }>(sql`
      select uc.quantity, (select sum(quantity)::int from user_card_editions e where e.user_card_id = uc.id) as editions
      from user_cards uc join cards c on c.id = uc.card_id where c.game_id = 1
    `);
    expect(rows).toEqual([{ quantity: 1, editions: 1 }]);

    const detail = await app.inject({ url: '/cards/1', headers: { cookie } });
    expect(detail.json().owned[0].editions).toMatchObject([{ kind: 'remake', quantity: 1 }]);
  });

  it('quand des exemplaires partent, les originaux partent d’abord, puis l’édition la plus nombreuse', async () => {
    const cookie = await register();
    await openAndReveal(cookie);
    const [{ id }] = (
      await db.execute<{ id: number }>(sql`
        select uc.id from user_cards uc join cards c on c.id = uc.card_id where c.game_id = 1
      `)
    ).rows as [{ id: number }];
    // 4 exemplaires : 1 original et 3 remakes.
    await db.execute(sql`update user_cards set quantity = 4 where id = ${id}`);
    await db.execute(sql`update user_card_editions set quantity = 3 where user_card_id = ${id}`);
    const editions = async () =>
      (
        await db.execute<{ q: number | null }>(
          sql`select sum(quantity)::int as q from user_card_editions where user_card_id = ${id}`,
        )
      ).rows[0]!.q;

    await db.execute(sql`update user_cards set quantity = 3 where id = ${id}`);
    expect(await editions()).toBe(3);
    await db.execute(sql`update user_cards set quantity = 1 where id = ${id}`);
    expect(await editions()).toBe(1);
  });

  it('« Afficher comme » : seulement les éditions tirées, nom et jaquette partout', async () => {
    const cookie = await register();
    const look = (gameId: number | null) =>
      app.inject({ method: 'PUT', url: '/cards/1/look', headers: { cookie }, payload: { gameId } });
    // Pas encore tirée : refusée.
    expect((await look(2)).json()).toEqual({ error: 'edition_locked' });
    await openAndReveal(cookie);
    const detail = await app.inject({ url: '/cards/1', headers: { cookie } });
    expect(detail.json().looks.choices.map((c: { gameId: number }) => c.gameId)).toEqual([1, 2]);
    expect(detail.json().looks.current).toBeNull();

    const chosen = await look(2);
    expect(chosen.statusCode).toBe(200);
    expect(chosen.json()).toMatchObject({ name: 'Original Remake', year: 2019, lookGameId: 2 });
    expect(chosen.json().looks.current).toBe(2);
    const collection = await app.inject({ url: '/collection', headers: { cookie } });
    const inCodex = collection.json().cards.find((c: { cardId: number }) => c.cardId === 1);
    expect(inCodex).toMatchObject({ name: 'Original Remake', lookGameId: 2 });

    // Recyclé ou pas, l'édition reste débloquée ; retour à l'original.
    await db.execute(sql`delete from user_card_editions`);
    expect((await look(2)).statusCode).toBe(200);
    expect((await look(null)).json()).toMatchObject({ name: 'Jeu 1', looks: { current: null } });
    // « Original » choisi : gardé, nom de la carte.
    expect((await look(1)).json()).toMatchObject({ name: 'Jeu 1', looks: { current: null } });
    // Un jeu d'une autre carte n'est jamais au choix.
    expect((await look(3)).json()).toEqual({ error: 'edition_locked' });
  });

  it('classeur : compact (une vignette par jeu) ou complet (une par édition), choix gardé', async () => {
    const cookie = await register();
    // Carte 3 en Normale (2 lignes : libre et liée), Holo et Full art.
    const { rows: me } = await db.execute<{ id: number }>(sql`select id from users limit 1`);
    const uid = me[0]!.id;
    const { rows: copies } = await db.execute<{
      id: number;
      finish: string;
      is_bound: boolean;
    }>(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, quantity) values
        (${uid}, 3, 'normal', false, 2), (${uid}, 3, 'normal', true, 1),
        (${uid}, 3, 'holo', false, 1), (${uid}, 3, 'fullart', false, 1),
        (${uid}, 4, 'normal', false, 1)
      returning id, finish, is_bound
    `);
    const holo = Number(copies.find((c) => c.finish === 'holo')!.id);
    const get = async (q: string) =>
      (await app.inject({ url: `/collection?${q}`, headers: { cookie } })).json();

    const compact = await get('sort=name&dir=asc');
    expect(compact).toMatchObject({ view: 'compact', total: 2, tiles: 2 });
    const c3 = compact.cards.find((c: { cardId: number }) => c.cardId === 3);
    // Meilleure édition par défaut : Full art ; éditions dans l'ordre Normale → Holo → Full art.
    expect(c3).toMatchObject({ copyEdition: 'fullart', preferred: false });
    expect(c3.editions.map((e: { edition: string }) => e.edition)).toEqual([
      'normal',
      'holo',
      'fullart',
    ]);
    expect(c3.editions[0].quantity).toBe(3);

    const full = await get('view=full&sort=name&dir=asc');
    expect(full).toMatchObject({ view: 'full', total: 2, tiles: 4 });
    expect(
      full.cards.map(
        (c: { cardId: number; copyEdition: string }) => `${c.cardId}:${c.copyEdition}`,
      ),
    ).toEqual(['3:normal', '3:holo', '3:fullart', '4:normal']);

    // Choix du joueur, gardé côté serveur ; puis retour à la meilleure.
    const put = (copyId: number | null) =>
      app.inject({
        method: 'PUT',
        url: `/collection/display/${c3.gameId}`,
        headers: { cookie },
        payload: { copyId },
      });
    expect((await put(holo)).statusCode).toBe(200);
    const chosen = (await get('')).cards.find((c: { cardId: number }) => c.cardId === 3);
    expect(chosen).toMatchObject({ copyEdition: 'holo', preferred: true });
    // Filtre d'édition : il force l'édition affichée.
    const filtered = await get('finish=normal');
    expect(filtered.cards.find((c: { cardId: number }) => c.cardId === 3).copyEdition).toBe(
      'normal',
    );
    expect((await put(null)).statusCode).toBe(200);
    expect((await get('')).cards.find((c: { cardId: number }) => c.cardId === 3).copyEdition).toBe(
      'fullart',
    );
    // Un exemplaire qui n'est pas à ce joueur ou pas de ce jeu : refusé.
    expect((await put(999_999)).statusCode).toBe(404);
  });
});

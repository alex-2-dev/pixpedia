import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, games, userCards, users, type Db } from '@pixpedia/db';
import { printSeries } from './series';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('printSeries (intégration, TEST_DATABASE_URL)', () => {
  let db: Db;
  let end: () => Promise<void>;
  const log = () => {};
  const cardsOf = async () =>
    (
      await db.execute<{ id: number; game_id: number; number: number }>(
        sql`select id, game_id, number from cards order by game_id`,
      )
    ).rows;

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, set_cards, sets, draw_pool, draw_pool_counts, pack_types, cards, series,
          game_companies, companies, game_franchises, franchises, game_genres, genres, game_versions, games
          restart identity cascade`,
    );
    await db.insert(games).values(
      [30, 10, 20].map((id) => ({
        id,
        name: `Jeu ${id}`,
        slug: `jeu-${id}`,
        summary: 'Un jeu de test.',
        releaseDecade: 2000,
        firstReleaseDate: new Date('2003-06-01'),
        totalRating: 50 + id,
        totalRatingCount: id * 10,
      })),
    );
  });

  afterAll(async () => {
    await end?.();
  });

  it('numérote les cartes par id de jeu et remplit le pool', async () => {
    const summary = await printSeries(db, 'S0', log);
    expect(summary.cards).toBe(3);
    expect((await cardsOf()).map((c) => [c.game_id, c.number])).toEqual([
      [10, 1],
      [20, 2],
      [30, 3],
    ]);
    // Jeux connus (20 votes ou plus) : tous dans le pack de base.
    const counts = summary.pools.find((p) => p.packType === 'standard')!.counts;
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('construit les sets par décennie, année, genre, développeur, éditeur et franchise', async () => {
    await db.insert(games).values(
      [40, 50].map((id) => ({
        id,
        name: `Jeu ${id}`,
        slug: `jeu-${id}`,
        summary: 'Un jeu de test.',
        releaseDecade: 2010,
        firstReleaseDate: new Date('2011-03-01'),
        totalRating: 80,
        totalRatingCount: 100,
      })),
    );
    await db.execute(sql`
      insert into genres (id, name, slug) values (12, 'Role-playing (RPG)', 'role-playing-rpg');
      insert into game_genres values (10, 12), (20, 12);
      insert into companies (id, name, slug) values (1, 'FromSoftware', 'fromsoftware'), (2, 'Solo', 'solo');
      insert into game_companies values (10, 1, 'developer'), (20, 1, 'developer'), (30, 1, 'developer'),
        (40, 1, 'developer'), (50, 1, 'developer'), (10, 2, 'publisher');
      insert into franchises (id, name, slug) values (5, 'Souls', 'souls');
      insert into game_franchises values (10, 5), (20, 5), (30, 5);
    `);
    const summary = await printSeries(db, 'S0', log);
    const { rows } = await db.execute<{ type: string; key: string; name: string; total: number }>(
      sql`select type, key, name, total from sets order by type, key`,
    );
    expect(rows).toEqual([
      { type: 'decade', key: '2000', name: 'Années 2000', total: 3 },
      { type: 'decade', key: '2010', name: 'Années 2010', total: 2 },
      { type: 'developer', key: 'fromsoftware', name: 'FromSoftware', total: 5 },
      { type: 'franchise', key: 'souls', name: 'Souls', total: 3 },
      { type: 'genre', key: 'role-playing-rpg', name: 'Role-playing (RPG)', total: 2 },
      { type: 'year', key: '2003', name: '2003', total: 3 },
      { type: 'year', key: '2011', name: '2011', total: 2 },
    ]);
    // L'éditeur « Solo » n'a qu'un jeu : sous le minimum de 5, pas de set.
    expect(summary.sets).toMatchObject({ developer: 1, publisher: 0, franchise: 1 });

    // Boutique (seuils de prod) : aucun set de test n'atteint 30 cartes, aucun pack créé.
    expect(summary.shopPacks).toBe(0);
    // Index de tirage dans set_cards : 1..n par set et rareté, sans copie dans draw_pool.
    const draw = await db.execute<{ ok: boolean }>(sql`
      select bool_and(c.n = x.n and x.max = x.n) as ok
      from set_draw_counts c
      join (select set_id, rarity, count(*)::int n, max(draw_idx) max from set_cards
            where draw_idx is not null group by 1, 2) x using (set_id, rarity)
    `);
    expect(draw.rows[0]!.ok).toBe(true);
  });

  it('crée un pack de boutique par set assez grand, prix selon la taille', async () => {
    const min = {
      decade: 3,
      year: 2,
      genre: 2,
      theme: 99,
      platform: 99,
      franchise: 3,
      developer: 5,
      publisher: 99,
    };
    const summary = await printSeries(db, 'S0', log, { shopMinCards: min });
    const packs = await db.execute<{
      code: string;
      cost: number;
      size: number;
      category: string;
    }>(sql`
      select code, cost, size, category from pack_types
      where filter ? 'set' and is_active order by code
    `);
    expect(summary.shopPacks).toBe(packs.rows.length);
    // 5 cartes au moins (un pack = 5 cartes différentes) : seul FromSoftware passe.
    expect(packs.rows).toEqual([
      { code: 'developer-fromsoftware', cost: 150, size: 5, category: 'developer' },
    ]);
    // Plus assez de cartes : le pack est désactivé, pas supprimé.
    await printSeries(db, 'S0', log);
    const after = await db.execute(sql`select count(*)::int n from pack_types
      where filter ? 'set' and is_active`);
    expect(after.rows[0]).toEqual({ n: 0 });
  });

  it('se recalcule alors que des joueurs possèdent des cartes, sans changer leurs id', async () => {
    const before = await cardsOf();
    const [user] = await db
      .insert(users)
      .values({
        username: 'joueur',
        email: 'j@x.fr',
        passwordHash: 'x',
        countryCode: 'FR',
        ageConfirmedAt: new Date(),
      })
      .returning();
    await db.insert(userCards).values({ userId: user!.id, cardId: before[0]!.id });

    await printSeries(db, 'S0', log);
    expect(await cardsOf()).toEqual(before);
  });

  it('garde la carte possédée d’un jeu sorti du catalogue, hors du tirage', async () => {
    const before = await cardsOf();
    // Une revue de modération sur la carte qui disparaît ne bloque pas le recalcul.
    await db.execute(sql`
      insert into card_reviews (card_id, verdict) select id, 'ok' from cards where game_id = 20
    `);
    await db.execute(sql`update games set status = 'excluded' where id in (10, 20)`);
    const summary = await printSeries(db, 'S0', log);

    // Jeu 10 : possédé, sa carte reste. Jeu 20 : personne ne l'a, sa carte disparaît.
    expect((await cardsOf()).map((c) => c.game_id)).toEqual([10, 30, 40, 50]);
    expect((await cardsOf())[0]!.id).toBe(before[0]!.id);
    const pool = await db.execute<{ game_id: number }>(
      sql`select distinct c.game_id from draw_pool d join cards c on c.id = d.card_id
          join pack_types p on p.id = d.pack_type_id where p.code = 'standard'`,
    );
    expect(pool.rows.map((r) => r.game_id).sort()).toEqual([30, 40, 50]);
    expect(summary.cards).toBe(3);
  });

  it('fusionne remakes et portages dans la carte d’origine, votes additionnés', async () => {
    await db.execute(sql`truncate user_cards, users restart identity cascade`);
    await db.insert(games).values([
      {
        id: 100,
        name: 'Original',
        slug: 'original',
        summary: 'Le jeu d’origine.',
        firstReleaseDate: new Date('1998-01-01'),
        releaseDecade: 1990,
        totalRating: 90,
        totalRatingCount: 10,
      },
      {
        id: 101,
        name: 'Original Remake',
        slug: 'original-remake',
        summary: 'Le remake.',
        gameType: 8,
        coverImageId: 'remake-cover',
        firstReleaseDate: new Date('2019-01-01'),
        releaseDecade: 2010,
        totalRating: 88,
        totalRatingCount: 40,
      },
      {
        id: 102,
        name: 'Original (portage)',
        slug: 'original-port',
        gameType: 11,
        status: 'excluded',
        statusReason: 'edition:port',
        firstReleaseDate: new Date('2001-01-01'),
        totalRating: 80,
        totalRatingCount: 5,
      },
    ]);
    // Édition collector sortie le même jour que le remake, sans vote : jamais choisie.
    await db.insert(games).values({
      id: 103,
      name: 'Original Remake : édition collector',
      slug: 'original-remake-collector',
      gameType: 8,
      coverImageId: 'collector-cover',
      firstReleaseDate: new Date('2019-01-01'),
      totalRatingCount: 0,
    });
    await db.execute(sql`
      insert into game_versions values (100, 101, 'remake'), (100, 102, 'port'), (100, 103, 'remake')
    `);
    await printSeries(db, 'S0', log);
    const cardGames = (await cardsOf()).map((c) => c.game_id);
    expect(cardGames).toContain(100);
    expect(cardGames).not.toContain(101);
    expect(cardGames).not.toContain(102);
    const { rows } = await db.execute<{
      id: number;
      edition_parent_id: number | null;
      edition_kind: string;
      is_known: boolean;
    }>(
      sql`select id, edition_parent_id, edition_kind, is_known from games where id >= 100 order by id`,
    );
    expect(rows).toEqual([
      // 10 + 40 + 5 votes = 55 : connu grâce à ses versions (20 au minimum).
      { id: 100, edition_parent_id: null, edition_kind: 'original', is_known: true },
      { id: 101, edition_parent_id: 100, edition_kind: 'remake', is_known: false },
      { id: 102, edition_parent_id: 100, edition_kind: 'port', is_known: false },
      { id: 103, edition_parent_id: 100, edition_kind: 'remake', is_known: false },
    ]);
    // La carte affiche la jaquette du remake le plus récent (pas du portage).
    const [original] = (
      await db.execute<{ display_cover_game_id: number | null }>(
        sql`select display_cover_game_id from games where id = 100`,
      )
    ).rows;
    expect(original!.display_cover_game_id).toBe(101);
  });

  it('un jeu inconnu reste une carte des sets, hors du pack de base', async () => {
    await db.insert(games).values({
      id: 200,
      name: 'Inconnu',
      slug: 'inconnu',
      summary: 'Personne ne le connaît.',
      firstReleaseDate: new Date('2003-02-01'),
      releaseDecade: 2000,
      totalRatingCount: 0,
    });
    await printSeries(db, 'S0', log);
    const [card] = await db
      .execute<{ rarity: string; in_pool: boolean; in_set: boolean }>(
        sql`
      select c.rarity,
        exists (select 1 from draw_pool d where d.card_id = c.id) as in_pool,
        exists (select 1 from set_cards sc where sc.card_id = c.id) as in_set
      from cards c where c.game_id = 200
    `,
      )
      .then((r) => r.rows);
    expect(card).toEqual({ rarity: 'starter', in_pool: false, in_set: true });
  });

  it('un jeu récent attend 6 mois et 10 notes avant d’entrer dans les packs', async () => {
    const now = new Date('2026-10-15T00:00:00Z');
    await db.insert(games).values([
      {
        id: 300,
        name: 'Tout neuf',
        slug: 'tout-neuf',
        summary: 'Sorti le mois dernier.',
        firstReleaseDate: new Date('2026-09-01'),
        releaseDecade: 2020,
        totalRating: 85,
        totalRatingCount: 200,
      },
      {
        id: 301,
        name: 'Sorti il y a 8 mois, peu noté',
        slug: 'peu-note',
        summary: 'Peu de notes.',
        firstReleaseDate: new Date('2026-02-01'),
        releaseDecade: 2020,
        totalRating: 85,
        totalRatingCount: 4,
      },
      {
        id: 302,
        name: 'Sorti il y a 8 mois, bien noté',
        slug: 'bien-note',
        summary: 'Assez de notes.',
        firstReleaseDate: new Date('2026-02-01'),
        releaseDecade: 2020,
        totalRating: 85,
        totalRatingCount: 30,
      },
    ]);
    await printSeries(db, 'S0', log, { now });
    const { rows } = await db.execute<{ id: number; is_drawable: boolean }>(
      sql`select id, is_drawable from games where id in (300, 301, 302) order by id`,
    );
    expect(rows).toEqual([
      { id: 300, is_drawable: false },
      { id: 301, is_drawable: false },
      { id: 302, is_drawable: true },
    ]);
  });
});

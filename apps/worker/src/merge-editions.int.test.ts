import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cards, createDb, games, series, userCards, users, type Db } from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS } from '@pixpedia/shared';
import { mergeOwnedEditions } from './merge-editions';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Fusion des remakes possédés (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  const log = () => {};

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, cards, series, game_versions, games restart identity cascade`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    await db.insert(games).values([
      { id: 1, name: 'Resident Evil 2', slug: 're2' },
      {
        id: 2,
        name: 'Resident Evil 2 (remake)',
        slug: 're2-remake',
        editionParentId: 1,
        editionKind: 'remake',
      },
      { id: 3, name: 'Tetris', slug: 'tetris' },
      {
        id: 4,
        name: 'Tetris (Game Boy)',
        slug: 'tetris-gb',
        editionParentId: 3,
        editionKind: 'port',
      },
    ]);
    const card = (gameId: number) => ({
      seriesId: s!.id,
      gameId,
      number: gameId,
      rarity: 'boss',
      scoreAtPrint: 0,
      atk: 50,
      def: 50,
      hp: 50,
      spd: 50,
      family: 'action',
    });
    await db.insert(cards).values([card(1), card(2), card(3), card(4)]);
    const [u] = await db
      .insert(users)
      .values({
        username: 'Leon',
        email: 'l@x.fr',
        passwordHash: 'x',
        countryCode: 'FR',
        ageConfirmedAt: new Date(),
      })
      .returning();
    // Leon a l'original et 2 remakes de RE2 (dont 1 pour l'échange), et seulement le portage de Tetris.
    await db.insert(userCards).values([
      { userId: u!.id, cardId: 1, quantity: 1, firstObtainedAt: new Date('2026-10-14') },
      {
        userId: u!.id,
        cardId: 2,
        quantity: 2,
        forTrade: 1,
        firstObtainedAt: new Date('2026-10-13'),
      },
      { userId: u!.id, cardId: 4, quantity: 1, isFavorite: true },
    ]);
  });

  afterAll(async () => {
    await end?.();
  });

  const owned = async () =>
    (
      await db.execute<{
        card_id: number;
        quantity: number;
        for_trade: number;
        is_favorite: boolean;
        editions: string | null;
        first: string;
      }>(sql`
        select uc.card_id, uc.quantity, uc.for_trade, uc.is_favorite, uc.first_obtained_at::date::text as first,
          (select string_agg(e.game_id || '×' || e.quantity, ',') from user_card_editions e where e.user_card_id = uc.id) as editions
        from user_cards uc order by uc.card_id
      `)
    ).rows;

  it('à sec : compte sans rien modifier', async () => {
    const before = await owned();
    const report = await mergeOwnedEditions(db, { dryRun: true, log });
    expect(report).toMatchObject({ rows: 2, copies: 3, players: 1, becomeDuplicates: 1 });
    expect(await owned()).toEqual(before);
  });

  it('fusionne en gardant chaque exemplaire, son édition et ses marquages', async () => {
    await mergeOwnedEditions(db, { dryRun: false, log });
    expect(await owned()).toEqual([
      // RE2 : 1 original + 2 remakes = 3 exemplaires (2 doublons), 1 gardé pour l'échange.
      {
        card_id: 1,
        quantity: 3,
        for_trade: 1,
        is_favorite: false,
        editions: '2×2',
        first: '2026-10-13',
      },
      // Tetris : la carte d'origine, avec l'édition Game Boy, favorite.
      {
        card_id: 3,
        quantity: 1,
        for_trade: 0,
        is_favorite: true,
        editions: '4×1',
        first: expect.any(String),
      },
    ]);
    // Rien à refaire au deuxième passage.
    expect((await mergeOwnedEditions(db, { dryRun: true, log })).rows).toBe(0);
  });
});

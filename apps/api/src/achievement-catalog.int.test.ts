import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cards, createDb, createSettings, games, series, type Db } from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS, RARITY_KEYS } from '@pixpedia/shared';
import { buildApp } from './app';

const url = process.env.TEST_DATABASE_URL;

/**
 * Catalogue de succès (retours D2) : succès spéciaux calculés par le serveur, récompense versée
 * une fois (éclats, titre ou badge en cosmétique), secrets cachés jusqu'au déblocage.
 */
describe.skipIf(!url)('Succès du catalogue (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-10-25T10:00:00Z');

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings: createSettings(db, 0),
      now: () => now,
    });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(sql`
      truncate users, seasons, series, games, cards, feature_flags, economy_config restart identity cascade
    `);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_TRADES', true), ('FEATURE_COMMUNITY', true)`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    // Une carte de chaque rareté, plus Pong (secret).
    const names = [...RARITY_KEYS.map((r) => `Jeu ${r}`), 'Pong'];
    await db
      .insert(games)
      .values(
        names.map((name, i) => ({
          id: i + 1,
          name,
          slug: `jeu-${i}`,
          status: 'eligible' as const,
        })),
      );
    await db.insert(cards).values(
      names.map((_, i) => ({
        id: i + 1,
        seriesId: s!.id,
        gameId: i + 1,
        number: i + 1,
        rarity: RARITY_KEYS[Math.min(i, RARITY_KEYS.length - 1)]!,
        scoreAtPrint: 0,
        atk: 50,
        def: 50,
        hp: 50,
        spd: 50,
        family: 'rpg' as const,
      })),
    );
  });

  async function player() {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Collec',
        email: 'collec@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { id: res.json().user.id as number, cookie: `${c.name}=${c.value}` };
  }

  it('Boss, Holo, une carte de chaque rareté ; secret caché puis débloqué', async () => {
    const { id, cookie } = await player();
    // Toutes les raretés (dont Boss), une en Holo ; pas encore Pong.
    await db.execute(sql`
      insert into user_cards (user_id, card_id, finish, quantity)
      select ${id}, c.id, case when c.id = 1 then 'holo' else 'normal' end, 1 from cards c where c.id <= 6
    `);
    const shardsBefore = (
      await db.execute<{ shards: number }>(sql`select shards from users where id = ${id}`)
    ).rows[0]!.shards;
    const page = (await app.inject({ url: '/achievements', headers: { cookie } })).json();
    const byCode = (code: string) => page.specials.find((s: { code: string }) => s.code === code);
    expect(byCode('first_boss')).toMatchObject({ done: true, category: 'rarity' });
    expect(byCode('first_holo')).toMatchObject({ done: true });
    expect(byCode('every_rarity')).toMatchObject({ done: true });
    // Secret pas encore débloqué : caché.
    expect(byCode('own_pong')).toMatchObject({ title: '???', done: false, reward: null });
    expect(page.total).toBeGreaterThanOrEqual(40);

    // Éclats (Boss 20 + Holo 20) et titre « Arc-en-ciel » en cosmétique.
    const shardsAfter = (
      await db.execute<{ shards: number }>(sql`select shards from users where id = ${id}`)
    ).rows[0]!.shards;
    expect(shardsAfter - shardsBefore).toBeGreaterThanOrEqual(40);
    const { rows: cos } = await db.execute(
      sql`select cosmetic_ref, kind from user_cosmetics where user_id = ${id} order by cosmetic_ref`,
    );
    expect(cos).toEqual([{ cosmetic_ref: 'achievement:every_rarity', kind: 'title' }]);

    // Pong : le secret se révèle ; rien n'est versé deux fois.
    await db.execute(sql`insert into user_cards (user_id, card_id, quantity) values (${id}, 7, 1)`);
    const again = (await app.inject({ url: '/achievements', headers: { cookie } })).json();
    expect(again.specials.find((s: { code: string }) => s.code === 'own_pong')).toMatchObject({
      title: 'Aux origines',
      done: true,
    });
    const { rows: times } = await db.execute(sql`
      select metric, count(*)::int as n from user_achievements
      where user_id = ${id} and metric like 'special:%' group by metric having count(*) > 1
    `);
    expect(times).toEqual([]);
    // Le titre se choisit sur le profil, avec son nom.
    const options = (await app.inject({ url: '/me/profile', headers: { cookie } })).json();
    expect(JSON.stringify(options)).toContain('Arc-en-ciel');
  });
});

import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS } from '@pixpedia/shared';
import { announceDrops } from './discord-drops';

const url = process.env.TEST_DATABASE_URL;

/** Annonce des Hall of Fame dans #drops (lot 5, §25.3). */
describe.skipIf(!url)('Annonces #drops (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  const now = new Date('2026-10-20T08:00:00Z');

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(sql`delete from drop_events where card_id = 990001`);
    await db.execute(sql`delete from users where username like 'drop_%'`);
    await db?.execute(
      sql`delete from discord_accounts a where not exists (select 1 from discord_links l where l.discord_id = a.discord_id)`,
    );
    const { rows } = await db.execute<{ id: number }>(sql`
      insert into series (code, name, rarity_params) values ('DD', 'Drops', ${JSON.stringify(DEFAULT_RARITY_PARAMS)}::jsonb)
      on conflict (code) do update set name = excluded.name returning id
    `);
    await db.execute(sql`
      insert into games (id, name, slug, is_known, status) values (990001, 'Chrono @everyone', 'dd-1', true, 'eligible')
      on conflict (id) do nothing
    `);
    await db.execute(sql`
      insert into cards (id, series_id, game_id, number, rarity, score_at_print, atk, def, hp, spd, family)
      values (990001, ${rows[0]!.id}, 990001, 990001, 'hof', 0, 50, 50, 50, 50, 'action')
      on conflict (id) do nothing
    `);
    for (const [name, discord, hidden] of [
      ['drop_lie', '123456789', false],
      ['drop_seul', null, false],
      ['drop_cache', null, true],
    ] as const) {
      const { rows: u } = await db.execute<{ id: number }>(sql`
        insert into users (username, email, password_hash, country_code, age_confirmed_at)
        values (${name}, ${`${name}@test.fr`}, 'x', 'FR', now()) returning id
      `);
      const id = u[0]!.id;
      if (discord) {
        await db.execute(sql`
          insert into discord_accounts (discord_id, username) values (${discord}, 'Lié#1')
          on conflict do nothing
        `);
        await db.execute(sql`
          insert into discord_links (discord_id, user_id, is_primary) values (${discord}, ${id}, true)
        `);
      }
      if (hidden) {
        await db.execute(
          sql`insert into user_profiles (user_id, hide_activity) values (${id}, true)`,
        );
      }
      await db.execute(sql`
        insert into drop_events (kind, user_id, card_id, created_at)
        values ('card_drop_hof', ${id}, 990001, ${new Date(now.getTime() - 60_000)})
      `);
    }
    // Un ancien tirage (plus d'une heure) : jamais rattrapé.
    await db.execute(sql`
      insert into drop_events (kind, user_id, card_id, created_at)
      select 'card_drop_hof', id, 990001, ${new Date(now.getTime() - 2 * 3_600_000)} from users where username = 'drop_seul'
    `);
  });

  afterAll(async () => {
    await db?.execute(sql`delete from users where username like 'drop_%'`);
    await db?.execute(
      sql`delete from discord_accounts a where not exists (select 1 from discord_links l where l.discord_id = a.discord_id)`,
    );
    await end?.();
  });

  it('sans webhook : rien ; avec : une annonce par tirage récent, mentions limitées', async () => {
    expect(await announceDrops(db, {}, { now })).toBe('skipped');
    const posts: { content: string; allowed_mentions: { users: string[] } }[] = [];
    const fake = (async (_url: string, init: { body: string }) => {
      posts.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const env = { DISCORD_DROPS_WEBHOOK: 'https://discord.test/webhook' };
    expect(await announceDrops(db, env, { now, fetch: fake })).toEqual({ sent: 2, seen: 3 });
    expect(posts.map((p) => p.content)).toEqual([
      '🏆 <@123456789> (drop_lie) a tiré **Chrono @everyone** en Hall of Fame !',
      '🏆 **drop_seul** a tiré **Chrono @everyone** en Hall of Fame !',
    ]);
    expect(posts.map((p) => p.allowed_mentions.users)).toEqual([['123456789'], []]);
    // Déjà annoncés : rien de plus au passage suivant.
    expect(await announceDrops(db, env, { now, fetch: fake })).toEqual({ sent: 0, seen: 0 });
  });

  it('Discord indisponible : rien n’est marqué, réessayé ensuite', async () => {
    await db.execute(sql`
      insert into drop_events (kind, user_id, card_id, created_at)
      select 'card_drop_hof', id, 990001, ${now} from users where username = 'drop_seul'
    `);
    const down = (async () => new Response(null, { status: 503 })) as unknown as typeof fetch;
    const env = { DISCORD_DROPS_WEBHOOK: 'https://discord.test/webhook' };
    expect(await announceDrops(db, env, { now, fetch: down })).toEqual({ sent: 0, seen: 1 });
    const ok = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    expect(await announceDrops(db, env, { now, fetch: ok })).toEqual({ sent: 1, seen: 1 });
  });
});

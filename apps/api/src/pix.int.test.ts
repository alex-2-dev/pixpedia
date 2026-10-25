import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { seedPixItems } from './services/pix';

const url = process.env.TEST_DATABASE_URL;

/**
 * « Mon Pix » (25/10) : tenues gagnées en jouant (vérifiées sur les données du jeu), refus
 * serveur d'une tenue non obtenue ou d'une expression verrouillée, Pix visible sur le profil
 * public ; jamais vendables ni échangeables.
 */
describe.skipIf(!url)('Mon Pix (intégration)', () => {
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
    await db.execute(sql`truncate users, pix_items, feature_flags restart identity cascade`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
    );
    expect(await seedPixItems(db)).toBeGreaterThanOrEqual(10);
  });

  async function player(name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: name,
        email: `${name.toLowerCase()}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { id: res.json().user.id as number, cookie: `${c.name}=${c.value}` };
  }
  const choice = (o: object) => ({
    head: null,
    face: null,
    body: null,
    hand: null,
    aura: null,
    profileMood: 'neutral',
    ...o,
  });

  it('tenue gagnée, tenue non obtenue refusée, expression verrouillée, profil public', async () => {
    const a = await player('Habilleur');
    const put = (o: object) =>
      app.inject({
        method: 'PUT',
        url: '/me/pix',
        headers: { cookie: a.cookie },
        payload: choice(o),
      });
    const first = (await app.inject({ url: '/me/pix', headers: { cookie: a.cookie } })).json();
    expect(first.items).toEqual([]);
    expect(first.moods.find((m: { mood: string }) => m.mood === 'surprised').unlocked).toBe(false);
    expect((await put({ head: 'ps_cap' })).json()).toEqual({ error: 'pix_item_not_owned' });

    // Tutoriel fini : le bandeau ninja ; mauvais emplacement refusé ; expression verrouillée refusée.
    await db.execute(sql`update users set tutorial_duel_done_at = now() where id = ${a.id}`);
    expect((await put({ body: 'ninja_band' })).json()).toEqual({ error: 'pix_item_not_owned' });
    expect((await put({ head: 'ninja_band', profileMood: 'surprised' })).json()).toEqual({
      error: 'pix_mood_locked',
    });
    const ok = await put({ head: 'ninja_band', profileMood: 'happy' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().equipped.head).toBe('ninja_band');

    const profile = (
      await app.inject({ url: '/profiles/Habilleur', headers: { cookie: a.cookie } })
    ).json();
    expect(profile.pix).toMatchObject({ mood: 'happy', outfit: { head: { code: 'ninja_band' } } });
  });

  it('jamais vendables ni échangeables : seules les tables de Pix référencent les tenues', async () => {
    const { rows } = await db.execute<{ table: string }>(sql`
      select distinct tc.table_name as table from information_schema.table_constraints tc
      join information_schema.constraint_column_usage cu on cu.constraint_name = tc.constraint_name
      where tc.constraint_type = 'FOREIGN KEY' and cu.table_name = 'pix_items'
    `);
    expect(rows.map((r) => r.table).sort()).toEqual(['user_pix', 'user_pix_items']);
  });
});

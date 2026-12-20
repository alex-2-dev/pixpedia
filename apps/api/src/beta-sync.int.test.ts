import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BETA_GAME_ONLY_SEASON_TABLES,
  BETA_ID_BASE,
  BETA_KEEP,
  createBetaSeasonCopies,
  createDb,
  keepBetaData,
} from '@pixpedia/db';

const url = process.env.TEST_DATABASE_URL;
const MIGRATIONS = fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url));

/**
 * Synchro de nuit de la bêta séparée (13/12) : l'ancienne base bêta (`…_beta_old`) garde ses
 * saisons de test, leur progression et ses sessions ; la nouvelle (`…_next`, copie du jeu) les
 * reçoit, sans rien d'autre de la bêta ; les compteurs repartent au-dessus de `BETA_ID_BASE`.
 */
describe.skipIf(!url)('Bêta séparée : synchro de nuit (intégration)', () => {
  const base = url ? url.replace(/\/[^/]+$/, '') : '';
  const oldName = 'pixpedia_test_beta_old';
  const nextName = 'pixpedia_test_beta_next';
  type Pool = ReturnType<typeof createDb>['pool'];
  let admin: Pool;
  let oldPool: Pool;
  let nextPool: Pool;

  const fresh = async (name: string) => {
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.query(`create database ${name}`);
    const { db, pool } = createDb(`${base}/${name}`);
    await migrate(db, { migrationsFolder: MIGRATIONS });
    return pool;
  };
  const one = async <T>(pool: Pool, q: string, p: unknown[] = []) =>
    (await pool.query(q, p)).rows[0] as T;

  beforeAll(async () => {
    admin = createDb(url).pool;
    oldPool = await fresh(oldName);
    nextPool = await fresh(nextName);
  }, 120_000);
  afterAll(async () => {
    await oldPool?.end();
    await nextPool?.end();
    await admin?.query(`drop database if exists ${oldName} with (force)`);
    await admin?.query(`drop database if exists ${nextName} with (force)`);
    await admin?.end();
  });

  it('toutes les colonnes de saison sont classées (bêta ou jeu)', async () => {
    const { rows } = await oldPool.query<{ table_name: string }>(
      `select distinct table_name from information_schema.columns
       where table_schema = 'public' and (column_name like '%season_id' or column_name = 'season_key')`,
    );
    const classified = new Set([...BETA_KEEP.map((k) => k.table), ...BETA_GAME_ONLY_SEASON_TABLES]);
    expect(rows.map((r) => r.table_name).filter((t) => !classified.has(t))).toEqual([]);
    const { rows: tables } = await oldPool.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const existing = new Set(tables.map((t) => t.table_name));
    expect(BETA_KEEP.map((k) => k.table).filter((t) => !existing.has(t))).toEqual([]);
  });

  it('garde les saisons de test et leur progression, le reste vient du jeu', async () => {
    const user = `insert into users (username, email, password_hash, country_code, age_confirmed_at)
                  values ($1, $2, 'x', 'FR', now()) returning id`;
    // Ancienne bêta : une joueuse, une vraie saison S1, sa copie de test « S2-beta » avec de la
    // progression, et une progression S1 (qui doit disparaître : elle vient du jeu).
    const lea = await one<{ id: number }>(oldPool, user, ['Lea', 'lea@test.fr']);
    const gone = await one<{ id: number }>(oldPool, user, ['Partie', 'partie@test.fr']);
    const s1 = await one<{ id: number }>(
      oldPool,
      `insert into seasons (code, number, name, theme_slug, starts_at, status)
       values ('S1', 1, 'S1', 'console-wars', now(), 'active') returning id`,
    );
    await oldPool.query(`select setval(pg_get_serial_sequence('seasons', 'id'), $1)`, [
      BETA_ID_BASE,
    ]);
    const s2b = await one<{ id: number }>(
      oldPool,
      `insert into seasons (code, number, name, theme_slug, starts_at, status, beta_of_id)
       values ('S2-beta', 2, 'S2 (bêta)', 'console-wars', now(), 'active', 99) returning id`,
    );
    expect(s2b.id).toBeGreaterThan(BETA_ID_BASE);
    for (const [uid, sid, xp] of [
      [lea.id, s2b.id, 500],
      [lea.id, s1.id, 7],
      [gone.id, s2b.id, 1],
    ])
      await oldPool.query(`insert into user_seasons (user_id, season_id, xp) values ($1, $2, $3)`, [
        uid,
        sid,
        xp,
      ]);
    await oldPool.query(
      `insert into sessions (token_hash, user_id, expires_at) values ('beta-token', $1, now() + interval '1 day')`,
      [lea.id],
    );
    // Max a réinitialisé son mot de passe sur le jeu : sa session bêta doit tomber.
    const max = await one<{ id: number }>(oldPool, user, ['Max', 'max@test.fr']);
    await oldPool.query(
      `insert into sessions (token_hash, user_id, expires_at) values ('max-token', $1, now() + interval '1 day')`,
      [max.id],
    );

    // Nouvelle copie du jeu : Léa existe (même id), « Partie » a été supprimée, la S1 du jeu a sa
    // propre progression, et une session du jeu (à effacer : autre cookie sur la bêta).
    await nextPool.query(user, ['Lea', 'lea@test.fr']);
    // Léa est cochée « Bêta-testeur » sur le jeu, pas Max (coché seulement dans l'ancienne bêta).
    await nextPool.query(`update users set beta_tester = true where username = 'Lea'`);
    await oldPool.query(`update users set beta_tester = true where username = 'Max'`);
    await nextPool.query(
      `insert into users (id, username, email, password_hash, country_code, age_confirmed_at)
       values ($1, 'Max', 'max@test.fr', 'nouveau-hash', 'FR', now())`,
      [max.id],
    );
    await nextPool.query(
      `insert into seasons (code, number, name, theme_slug, starts_at, status)
       values ('S1', 1, 'S1', 'console-wars', now(), 'active')`,
    );
    await nextPool.query(`insert into user_seasons (user_id, season_id, xp) values ($1, $2, 42)`, [
      lea.id,
      s1.id,
    ]);
    await nextPool.query(
      `insert into sessions (token_hash, user_id, expires_at) values ('game-token', $1, now() + interval '1 day')`,
      [lea.id],
    );

    const report = await keepBetaData(oldPool, nextPool, () => undefined);
    expect(report.kept.seasons).toBe(1);
    expect(report.kept.user_seasons).toBe(1);
    expect(report.dropped.user_seasons).toBe(1);
    expect(report.dropped.sessions).toBe(1);

    const { rows: progress } = await nextPool.query(
      `select s.code, us.xp from user_seasons us join seasons s on s.id = us.season_id order by s.code`,
    );
    // S1 = valeur du jeu (42, pas 7) ; S2-beta = progression de test gardée.
    expect(progress).toEqual([
      { code: 'S1', xp: 42 },
      { code: 'S2-beta', xp: 500 },
    ]);
    const { rows: tokens } = await nextPool.query(`select token_hash from sessions`);
    expect(tokens).toEqual([{ token_hash: 'beta-token' }]);

    // Testeurs : seulement les joueurs cochés sur le jeu, jamais ceux de l'ancienne bêta.
    const { rows: testers } = await nextPool.query(
      `select username from users where beta_tester order by username`,
    );
    expect(testers).toEqual([{ username: 'Lea' }]);

    // Compteurs au-dessus de la plage bêta : une nouvelle ligne ne croise jamais le jeu.
    const fresh = await one<{ id: number }>(nextPool, user, ['Nouveau', 'nouveau@test.fr']);
    expect(fresh.id).toBeGreaterThan(BETA_ID_BASE);
  });

  it('crée la copie de test d’une saison ouverte en bêta, avec la progression déjà faite', async () => {
    // Suite du test précédent : la S1 du jeu (Léa à 42 XP) est ouverte en bêta sur le jeu.
    await nextPool.query(`update seasons set beta_opened_at = now() where code = 'S1'`);
    await nextPool.query(
      `insert into economy_config (season_id, key, value)
       select id, 'pack.daily', '3'::jsonb from seasons where code = 'S1'`,
    );
    expect(await createBetaSeasonCopies(nextPool, () => undefined)).toEqual(['S1-beta']);

    const copy = await one<{
      id: number;
      status: string;
      ends_at: Date | null;
      orig: string;
    }>(
      nextPool,
      `select c.id, c.status, c.ends_at, o.code as orig
       from seasons c join seasons o on o.id = c.beta_of_id where c.code = 'S1-beta'`,
    );
    expect(copy).toMatchObject({ status: 'active', ends_at: null, orig: 'S1' });
    expect(copy.id).toBeGreaterThan(BETA_ID_BASE);
    // Progression et réglages repris : le testeur peut finir la saison sur la bêta.
    const xp = await one<{ xp: number }>(
      nextPool,
      `select xp from user_seasons where season_id = $1`,
      [copy.id],
    );
    expect(xp.xp).toBe(42);
    const eco = await one<{ n: number }>(
      nextPool,
      `select count(*)::int as n from economy_config where season_id = $1`,
      [copy.id],
    );
    expect(eco.n).toBe(1);

    // Une seule copie par saison, même après plusieurs synchros.
    expect(await createBetaSeasonCopies(nextPool, () => undefined)).toEqual([]);
  });

  it('refuse toute base cible qui n’est pas une copie « …_next »', async () => {
    await expect(keepBetaData(nextPool, oldPool, () => undefined)).rejects.toThrow(/refusée/);
  });
});

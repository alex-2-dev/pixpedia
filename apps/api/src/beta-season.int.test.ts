import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, featureFlags, seasons, type Db } from '@pixpedia/db';
import { buildApp } from './app';

const url = process.env.TEST_DATABASE_URL;

/**
 * Bêta séparée, saisons en bêta (13/12) : le testeur choisit la saison qu'il joue (copie de test
 * d'une saison ouverte en bêta) ; sans choix, la saison du jeu. Sur le jeu, la copie n'existe pas
 * pour les joueurs et le sélecteur répond 404.
 */
describe.skipIf(!url)('Bêta séparée : choix de saison (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-12-13T10:00:00Z');
  let s2 = 0;
  let copy = 0;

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
    delete process.env.PIXPEDIA_ENV;
    await db.execute(sql`truncate users, seasons, feature_flags restart identity cascade`);
    await db.insert(featureFlags).values({ key: 'FEATURE_SEASONS', enabled: true });
    const base = { themeSlug: 'console-wars', themeRules: {} };
    await db.insert(seasons).values({
      ...base,
      code: 'S1',
      number: 1,
      name: 'CONSOLE WARS',
      startsAt: new Date('2026-12-01T00:00:00Z'),
      endsAt: new Date('2027-02-01T00:00:00Z'),
      status: 'active',
    });
    const [orig] = await db
      .insert(seasons)
      .values({
        ...base,
        code: 'S2',
        number: 2,
        name: 'S2',
        startsAt: new Date('2027-02-01T00:00:00Z'),
        status: 'draft',
        betaOpenedAt: now,
      })
      .returning();
    s2 = orig!.id;
    const [c] = await db
      .insert(seasons)
      .values({
        ...base,
        code: 'S2-beta',
        number: 2,
        name: 'S2 (bêta)',
        startsAt: now,
        status: 'active',
        betaOfId: s2,
      })
      .returning();
    copy = c!.id;
  });
  afterEach(() => {
    delete process.env.PIXPEDIA_ENV;
  });

  const signIn = async (username: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        email: `${username.toLowerCase()}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    expect(res.statusCode).toBe(201);
    await db.execute(sql`update users set beta_tester = true where username = ${username}`);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { cookie: `${c.name}=${c.value}` };
  };
  const seasonCode = async (headers: { cookie: string }) => {
    const res = await app.inject({ method: 'GET', url: '/season', headers });
    expect(res.statusCode).toBe(200);
    return res.json().season.code as string;
  };

  it('sur le jeu : la copie de test est invisible et le sélecteur n’existe pas', async () => {
    const h = await signIn('Joueur');
    expect(await seasonCode(h)).toBe('S1');
    const res = await app.inject({ method: 'GET', url: '/beta/season', headers: h });
    expect(res.statusCode).toBe(404);
  });

  it('sur la bêta : chaque testeur joue la saison qu’il a choisie', async () => {
    const lea = await signIn('Lea');
    const max = await signIn('Max');
    process.env.PIXPEDIA_ENV = 'beta';

    const list = await app.inject({ method: 'GET', url: '/beta/season', headers: lea });
    expect(list.json()).toEqual({
      game: { code: 'S1', name: 'CONSOLE WARS' },
      options: [{ id: copy, code: 'S2-beta', name: 'S2 (bêta)', number: 2 }],
      chosenId: null,
    });
    expect(await seasonCode(lea)).toBe('S1');

    // Une saison du jeu n'est pas un choix possible, seulement une copie de test.
    const bad = await app.inject({
      method: 'PUT',
      url: '/beta/season',
      headers: lea,
      payload: { seasonId: s2 },
    });
    expect(bad.statusCode).toBe(404);

    const put = await app.inject({
      method: 'PUT',
      url: '/beta/season',
      headers: lea,
      payload: { seasonId: copy },
    });
    expect(put.statusCode).toBe(200);
    expect(await seasonCode(lea)).toBe('S2-beta');
    // Le choix est propre à chaque testeur.
    expect(await seasonCode(max)).toBe('S1');

    // Saison retirée de la bêta sur le jeu : retour à la saison du jeu.
    await db.execute(sql`update seasons set beta_opened_at = null where id = ${s2}`);
    expect(await seasonCode(lea)).toBe('S1');
    await db.execute(sql`update seasons set beta_opened_at = now() where id = ${s2}`);

    // Revenir à la saison du jeu.
    await app.inject({
      method: 'PUT',
      url: '/beta/season',
      headers: lea,
      payload: { seasonId: null },
    });
    expect(await seasonCode(lea)).toBe('S1');
  });
});

import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, purgeHelpQueries, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { seedHelpArticles } from './services/help';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;
const aide = fileURLToPath(new URL('../../../docs/aide', import.meta.url));

/**
 * « Demande à Pix » (25/10) : fiches amorcées depuis docs/aide sans jamais écraser une fiche
 * corrigée, recherche (synonymes, fautes), questions notées, 👍/👎, questions sans réponse
 * dans le dashboard, effacement après 30 jours.
 */
describe.skipIf(!url)('Demande à Pix (intégration)', () => {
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
    await db.execute(sql`truncate users, help_articles, help_queries restart identity cascade`);
  });

  it('amorçage, recherche, avis, question sans réponse, édition et effacement', async () => {
    expect(await seedHelpArticles(db, aide)).toBeGreaterThanOrEqual(13);
    expect(await seedHelpArticles(db, aide)).toBe(0);
    // Fiche jamais retouchée par un admin : suit le fichier à chaque démarrage.
    await db.execute(sql`update help_articles set body = 'ancienne version' where slug = 'forge'`);
    expect(await seedHelpArticles(db, aide)).toBe(1);
    const { rows: forge } = await db.execute<{ body: string }>(
      sql`select body from help_articles where slug = 'forge'`,
    );
    expect(forge[0]!.body).toContain('au double du prix');

    const hof = await app.inject({
      url: `/help/search?q=${encodeURIComponent('c’est quoi un hof')}&page=/codex`,
    });
    expect(hof.json().hits[0]).toMatchObject({ slug: 'raretes', title: 'Les raretés' });
    const queryId = hof.json().queryId as number;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/help/feedback',
          payload: { queryId, helpful: true },
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: '/help/search?q=recylcage' })).json().hits[0].slug).toBe(
      'doublons',
    );
    const none = (await app.inject({ url: '/help/search?q=pizza%20margherita' })).json();
    expect(none.hits).toEqual([]);
    expect(
      (await app.inject({ url: '/help/context?page=/combat/deck/2' })).json().questions[0],
    ).toBe('Pourquoi je ne peux pas valider mon deck ?');

    // Dashboard : la question sans réponse remonte ; une fiche corrigée n'est plus écrasée.
    const reg = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: 'Admin',
        email: 'admin@test.fr',
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
      },
    });
    const adminId = reg.json().user.id as number;
    await db.execute(sql`update users set role = 'admin' where id = ${adminId}`);
    const cookie = await staffCookie(db, adminId);
    const unanswered = (
      await app.inject({ url: '/admin/beta/help-unanswered', headers: { cookie } })
    ).json();
    expect(unanswered.questions).toEqual([
      expect.objectContaining({ query: 'pizza margherita', n: 1 }),
    ]);
    const stats = (await app.inject({ url: '/admin/help', headers: { cookie } })).json();
    expect(stats.articles.find((a: { slug: string }) => a.slug === 'raretes')).toMatchObject({
      asked: 1,
      up: 1,
    });
    const edited = await app.inject({
      method: 'PUT',
      url: '/admin/help/raretes',
      headers: { cookie },
      payload: {
        title: 'Raretés (corrigée)',
        questions: ['C’est quoi un HoF ?', 'Quelles raretés ?'],
        keywords: ['hof'],
        pages: ['/codex'],
        body: 'Six raretés, du Starter au Hall of Fame.',
        active: true,
      },
    });
    expect(edited.statusCode).toBe(200);
    await seedHelpArticles(db, aide);
    const { rows } = await db.execute(sql`select title from help_articles where slug = 'raretes'`);
    expect(rows).toEqual([{ title: 'Raretés (corrigée)' }]);
    // Sans session admin : refus.
    expect((await app.inject({ url: '/admin/help' })).statusCode).toBe(401);

    // 30 jours plus tard : questions effacées.
    // Les questions sont datées par la base (heure réelle), pas par l’horloge du test.
    expect(await purgeHelpQueries(db, new Date(Date.now() + 31 * 86_400_000))).toEqual({
      deleted: 3,
    });
  });
});

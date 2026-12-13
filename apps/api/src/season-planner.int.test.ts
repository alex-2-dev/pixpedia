import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  gamePlatforms,
  games,
  platforms,
  seasons,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS, RARITY_KEYS, parseSeasonCardsCsv } from '@pixpedia/shared';
import { buildApp } from './app';
import { staffCookieByName } from './test-staff';
import { importSetCards } from './services/season-planner';

const url = process.env.TEST_DATABASE_URL;

/**
 * Planificateur de saisons (lot 3c, `FEATURE_SEASON_PLANNER`) : brouillon copié de la saison
 * précédente, set généré (par faction) et édité, liste de contrôle, 2 validations, statuts,
 * verrou d'une saison lancée, export puis import JSON.
 * 60 jeux connus : un tiers Nintendo, un tiers Sega, un tiers multiplateforme.
 */
describe.skipIf(!url)('Planificateur de saisons (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-16T10:00:00Z');
  // Set réduit pour les tests : 20 cartes.
  const DISTRIBUTION = { starter: 8, bonus: 5, combo: 3, boss: 2, final: 1, hof: 1 };

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, seasons, events, draw_pool, draw_pool_counts, pack_types, cards, series, games, platforms, feature_flags, economy_config, ui_themes restart identity cascade`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    await db.insert(platforms).values([
      { id: 1, name: 'Switch', slug: 'switch', family: 'nintendo' },
      { id: 2, name: 'Mega Drive', slug: 'md', family: 'sega' },
      { id: 3, name: 'PC', slug: 'pc', family: 'pc' },
      { id: 4, name: 'PS5', slug: 'ps5', family: 'playstation' },
    ]);
    for (let i = 1; i <= 60; i++) {
      await db.insert(games).values({
        id: 1000 + i,
        name: `Jeu ${i}`,
        slug: `jeu-${i}`,
        status: 'eligible',
        isKnown: true,
        isDrawable: true,
        firstReleaseDate: new Date(`${1985 + (i % 40)}-06-01`),
      });
      const fam = i % 3;
      for (const p of fam === 0 ? [1] : fam === 1 ? [2] : [3, 4]) {
        await db.insert(gamePlatforms).values({ gameId: 1000 + i, platformId: p });
      }
      await db.insert(cards).values({
        id: i,
        seriesId: s!.id,
        gameId: 1000 + i,
        number: i,
        rarity: RARITY_KEYS[i % RARITY_KEYS.length]!,
        scoreAtPrint: 1000 - i,
        atk: 50,
        def: 50,
        hp: 50,
        spd: 50,
        family: 'action',
      });
    }
    await db.insert(seasons).values({
      code: 'S0',
      number: 0,
      name: 'PRESS START',
      themeSlug: 'press-start',
      startsAt: new Date('2026-10-12T22:00:00Z'),
      status: 'active',
      cardDesign: { line1: 'TESTEUR', line2: 'BÊTA', terminal: 'OK', accent: '#39ff6a' },
    });
    await db.execute(sql`insert into ui_themes (slug, name) values ('press-start', 'PRESS START')`);
    settings = createSettings(db, 0);
    app = await buildApp({ db, rateLimit: false, cookieSecure: false, settings, now: () => now });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate users, feature_flags restart identity cascade`);
    await db.execute(sql`delete from seasons where code <> 'S0'`);
    await db.execute(sql`delete from moderation_log`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_SEASONS', true), ('FEATURE_SEASON_PLANNER', true)`,
    );
    // Réglages de S0 (vidés avec les comptes : `updated_by`).
    await db.execute(sql`
      insert into economy_config (season_id, key, value)
      select id, 'seasonSet.distribution', ${JSON.stringify(DISTRIBUTION)}::jsonb from seasons where code = 'S0'
      on conflict do nothing
    `);
    now = new Date('2026-10-16T10:00:00Z');
  });

  async function admin(name: string): Promise<string> {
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
    await db.execute(sql`update users set role = 'admin' where username = ${name}`);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return `${c.name}=${c.value}; ${await staffCookieByName(db, name)}`;
  }

  const call = (
    cookie: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url: path,
      headers: { cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const newS1 = (cookie: string) =>
    call(cookie, 'POST', '/admin/seasons', {
      code: 'S1',
      number: 1,
      name: 'PRESS START',
      startsAt: '2027-01-08T19:00:00+01:00',
      playDays: 84,
      transitionDays: 7,
    });

  /** Remplit tout ce que la liste de contrôle demande, sauf les validations. */
  async function fillChecklist(cookie: string) {
    for (const kind of ['teaser', 'launch', 'end_reminder', 'recap']) {
      expect(
        (
          await call(cookie, 'PUT', `/admin/seasons/S1/announcements/${kind}`, {
            title: kind,
            body: 'Texte',
          })
        ).statusCode,
      ).toBe(200);
    }
    await call(cookie, 'PUT', '/admin/seasons/S1/economy/planner.simulationTarget', {
      value: { profile: 'régulier', minShare: 0, maxShare: 1 },
    });
    expect((await call(cookie, 'POST', '/admin/seasons/S1/simulate')).statusCode).toBe(200);
    await call(cookie, 'POST', '/admin/seasons/S1/preview-validated');
  }

  it('lot coupé ou joueur : pas de planificateur', async () => {
    const a = await admin('Alexis');
    await db.execute(
      sql`update feature_flags set enabled = false where key = 'FEATURE_SEASON_PLANNER'`,
    );
    expect((await call(a, 'GET', '/admin/seasons')).statusCode).toBe(404);
    await db.execute(
      sql`update feature_flags set enabled = true where key = 'FEATURE_SEASON_PLANNER'`,
    );
    await db.execute(sql`update users set role = 'player'`);
    expect((await call(a, 'GET', '/admin/seasons')).statusCode).toBe(401);
  });

  it('brouillon copié de S0, set par faction, liste de contrôle, 2 admins, programmée', async () => {
    const a = await admin('Alexis');
    const b = await admin('Alexandre');
    expect((await newS1(a)).statusCode).toBe(201);
    expect((await newS1(a)).statusCode).toBe(409);

    // Frise : S0 sans date de fin alors que S1 est prévue.
    const timeline = (await call(a, 'GET', '/admin/seasons')).json();
    expect(timeline.seasons.map((s: { code: string }) => s.code)).toEqual(['S0', 'S1']);
    expect(timeline.alerts).toContainEqual(
      expect.objectContaining({ kind: 'open_ended', a: 'S0', b: 'S1' }),
    );

    // Réglages, thème et carte de saison copiés de S0.
    let detail = (await call(a, 'GET', '/admin/seasons/S1')).json();
    expect(detail.season.status).toBe('draft');
    expect(detail.season.cardDesign.line1).toBe('TESTEUR');
    expect(
      detail.economy.find((e: { key: string }) => e.key === 'seasonSet.distribution'),
    ).toMatchObject({
      value: DISTRIBUTION,
      source: 'season',
    });

    // Set par faction : 8 Nintendo, 6 Sega, 6 multiplateforme.
    const gen = await call(a, 'POST', '/admin/seasons/S1/set/generate', {
      generator: 'factions',
      quotas: { nintendo: 8, sega: 6, multi: 6 },
    });
    expect(gen.json()).toEqual({ cards: 20 });
    detail = (await call(a, 'GET', '/admin/seasons/S1')).json();
    expect(detail.set.issues).toEqual([]);
    expect(
      detail.set.entries.filter((e: { faction: string }) => e.faction === 'sega'),
    ).toHaveLength(6);

    // Liste incomplète : refusée, avec les contrôles en défaut.
    let res = await call(a, 'POST', '/admin/seasons/S1/status', { to: 'ready' });
    expect(res.statusCode).toBe(409);
    expect(res.json().failing).toEqual([
      'dates',
      'simulation',
      'cosmetics',
      'announcements',
      'approvals',
    ]);

    // S0 reçoit une date de fin (CLI `season end`), puis tout le reste.
    await db.execute(sql`
      update seasons set play_ends_at = '2027-01-01T18:00:00Z', ends_at = '2027-01-08T18:00:00Z' where code = 'S0'
    `);
    await fillChecklist(a);
    await call(a, 'POST', '/admin/seasons/S1/approve', { approve: true });
    res = await call(a, 'POST', '/admin/seasons/S1/status', { to: 'ready' });
    expect(res.json().failing).toEqual(['approvals']);
    await call(b, 'POST', '/admin/seasons/S1/approve', { approve: true });
    expect((await call(a, 'POST', '/admin/seasons/S1/status', { to: 'ready' })).json()).toEqual({
      status: 'ready',
    });
    expect((await call(a, 'POST', '/admin/seasons/S1/status', { to: 'scheduled' })).json()).toEqual(
      {
        status: 'scheduled',
      },
    );

    // Un changement du set la ramène en brouillon : validations et simulation à refaire.
    const card = detail.set.entries[0].cardId;
    expect(
      (await call(a, 'PUT', `/admin/seasons/S1/set/${card}`, { rarity: 'starter' })).statusCode,
    ).toBe(200);
    detail = (await call(a, 'GET', '/admin/seasons/S1')).json();
    expect(detail.season.status).toBe('draft');
    expect(detail.approvals).toEqual([]);
    const failing = detail.checklist
      .filter((c: { ok: boolean }) => !c.ok)
      .map((c: { key: string }) => c.key);
    expect(failing).toEqual(['set', 'simulation', 'approvals']);
  });

  it('ouvrir en bêta (13/12) : noté sur la saison, sans changer sa date ni son statut', async () => {
    const a = await admin('Alexis');
    expect((await newS1(a)).statusCode).toBe(201);
    expect((await call(a, 'PUT', '/admin/seasons/S1/beta', { open: true })).statusCode).toBe(200);
    let s = (await call(a, 'GET', '/admin/seasons/S1')).json().season;
    expect(s.betaOpenedAt).toBeTruthy();
    expect(s.status).toBe('draft');
    expect((await call(a, 'PUT', '/admin/seasons/S1/beta', { open: false })).statusCode).toBe(200);
    s = (await call(a, 'GET', '/admin/seasons/S1')).json().season;
    expect(s.betaOpenedAt).toBeNull();
    // Une copie de test de la bêta ne s'ouvre pas en bêta.
    await db.execute(sql`update seasons set beta_of_id = 1 where code = 'S1'`);
    expect((await call(a, 'PUT', '/admin/seasons/S1/beta', { open: true })).statusCode).toBe(409);
  });

  it('aperçu jour J : un admin voit S1 en lecture seule, un joueur est refusé', async () => {
    const a = await admin('Alexis');
    expect((await newS1(a)).statusCode).toBe(201);
    const gen = await call(a, 'POST', '/admin/seasons/S1/set/generate', {
      generator: 'best-of',
      eras: [{ label: 'tout', from: null, to: null, count: 20 }],
      franchiseCap: 2,
    });
    expect(gen.json()).toEqual({ cards: 20 });
    const view = await call(a, 'GET', '/season?apercu=S1');
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({
      preview: true,
      season: { code: 'S1', playing: true },
      set: { owned: 0 },
      pass: { xp: 0, tier: 0 },
    });
    expect(view.json().set.total).toBeGreaterThan(0);
    const cards = (await call(a, 'GET', '/season/cards?apercu=S1')).json().cards;
    expect(cards.length).toBe(view.json().set.total);
    expect(cards.every((c: { owned: boolean }) => !c.owned)).toBe(true);
    // Rien n'est écrit pour l'admin dans S1.
    const { rows } = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from user_seasons us join seasons s on s.id = us.season_id where s.code = 'S1'
    `);
    expect(rows[0]!.n).toBe(0);
    await db.execute(sql`update users set role = 'player'`);
    expect((await call(a, 'GET', '/season?apercu=S1')).statusCode).toBe(403);
  });

  it('une saison lancée garde son set et ses taux ; ses textes restent corrigeables', async () => {
    const a = await admin('Alexis');
    expect(
      (await call(a, 'POST', '/admin/seasons/S0/set/generate', { generator: 'copy', from: 'S0' }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await call(a, 'PUT', '/admin/seasons/S0/economy/seasonPack.hofGuaranteeEvery', {
          value: 10,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await call(a, 'PATCH', '/admin/seasons/S0', { startsAt: '2026-10-20T00:00:00Z' }))
        .statusCode,
    ).toBe(409);
    expect(
      (await call(a, 'PATCH', '/admin/seasons/S0', { teaser: 'Bientôt la S1' })).statusCode,
    ).toBe(200);
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from moderation_log where action = 'season' and details->>'what' = 'edit'`,
    );
    expect(rows[0]!.n).toBe(1);
  });

  it('thème : refuse un contraste insuffisant, garde les jetons d’un thème envoyé', async () => {
    const a = await admin('Alexis');
    await newS1(a);
    let res = await call(a, 'PUT', '/admin/seasons/S1/theme', {
      slug: 'console-wars',
      name: 'CONSOLE WARS',
      vars: { ink: '#101010', parch: '#202020' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('theme_contrast');
    res = await call(a, 'PUT', '/admin/seasons/S1/theme', {
      slug: 'console-wars',
      name: 'CONSOLE WARS',
      vars: { ink: '#0a0a14', parch: '#f2f2f2', rune: '#ff5a5f' },
    });
    expect(res.statusCode).toBe(200);
    const detail = (await call(a, 'GET', '/admin/seasons/S1')).json();
    expect(detail.theme).toMatchObject({
      slug: 'console-wars',
      builtIn: false,
      contrastIssues: [],
    });
    // Un thème livré en CSS (PRESS START) ne reçoit pas de jetons.
    res = await call(a, 'PUT', '/admin/seasons/S1/theme', {
      slug: 'press-start',
      name: 'PRESS START',
      vars: { rune: '#00ff00' },
    });
    expect(res.json().error).toBe('theme_built_in');
  });

  it('exporte puis importe une saison (set retrouvé par id IGDB, en brouillon)', async () => {
    const a = await admin('Alexis');
    await newS1(a);
    await call(a, 'POST', '/admin/seasons/S1/set/generate', { generator: 'copy', from: 'S0' });
    await call(a, 'POST', '/admin/seasons/S1/set/generate', {
      generator: 'best-of',
      eras: [{ label: 'tout', from: null, to: null, count: 20 }],
      franchiseCap: 2,
    });
    await call(a, 'PUT', '/admin/seasons/S1/factions', [
      { slug: 'nintendo', name: 'Nintendo', color: '#e60012', emblem: 'champignon' },
    ]);
    await call(a, 'PUT', '/admin/seasons/S1/fronts', [{ week: 2, faction: 'nintendo' }]);
    expect(
      (await call(a, 'PUT', '/admin/seasons/S1/fronts', [{ week: 3, faction: 'sega' }])).statusCode,
    ).toBe(400);
    const exported = (await call(a, 'GET', '/admin/seasons/S1/export')).json();
    expect(exported.set).toHaveLength(20);
    expect(exported.fronts).toEqual([{ week: 2, faction: 'nintendo' }]);

    const res = await call(a, 'POST', '/admin/seasons/import', {
      ...exported,
      code: 'S2',
      number: 2,
      startsAt: '2027-04-16T19:00:00+02:00',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ code: 'S2', missing: [] });
    const s2 = (await call(a, 'GET', '/admin/seasons/S2')).json();
    expect(s2.season.status).toBe('draft');
    expect(s2.set.entries.map((e: { cardId: number }) => e.cardId)).toEqual(
      (await call(a, 'GET', '/admin/seasons/S1'))
        .json()
        .set.entries.map((e: { cardId: number }) => e.cardId),
    );
    expect(s2.factions).toHaveLength(1);
    // Un brouillon sans joueur se supprime ; une saison lancée jamais.
    expect((await call(a, 'DELETE', '/admin/seasons/S2')).statusCode).toBe(204);
    expect((await call(a, 'DELETE', '/admin/seasons/S0')).statusCode).toBe(409);
  });

  it('import en masse des cartes du set (CSV, 12/12) : ajout, erreurs bloquantes, remplacement', async () => {
    const a = await admin('Alexis');
    await newS1(a);
    await call(a, 'PUT', '/admin/seasons/S1/factions', [
      { slug: 'nintendo', name: 'Nintendo', color: '#e60012', emblem: 'champignon' },
    ]);
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from users where username = 'Alexis'`,
    );
    const adminId = rows[0]!.id;
    const parse = (csv: string) => {
      const r = parseSeasonCardsCsv(csv);
      expect(r.errors).toEqual([]);
      return r.rows;
    };
    const add = parse(
      'igdb_id;rarete;faction;nom\n1001;boss;nintendo;Jeu 1\n1002;Hall of Fame;;Autre nom\n1003;starter;;',
    );
    // À sec : rapport sans écriture.
    const dry = await importSetCards(db, 'S1', add, { mode: 'add', dryRun: true, adminId });
    expect(dry).toMatchObject({ before: 0, after: 3, added: 3, missing: [], badFaction: [] });
    expect(dry.renamed).toEqual([{ gameId: 1002, file: 'Autre nom', catalogue: 'Jeu 2' }]);
    expect((await call(a, 'GET', '/admin/seasons/S1')).json().set.entries).toHaveLength(0);

    await importSetCards(db, 'S1', add, { mode: 'add', dryRun: false, adminId });
    let entries = (await call(a, 'GET', '/admin/seasons/S1')).json().set.entries;
    expect(
      entries
        .map((e: { cardId: number; rarity: string; faction: string | null }) => [
          e.cardId,
          e.rarity,
          e.faction,
        ])
        .sort(),
    ).toEqual([
      [1, 'boss', 'nintendo'],
      [2, 'hof', null],
      [3, 'starter', null],
    ]);

    // Jeu absent ou faction inconnue : rien n'est écrit.
    const bad = await importSetCards(
      db,
      'S1',
      parse('igdb_id;rarete;faction\n1004;combo;sega\n99999;boss;'),
      {
        mode: 'add',
        dryRun: false,
        adminId,
      },
    );
    expect(bad).toMatchObject({
      missing: [99999],
      badFaction: [{ gameId: 1004, faction: 'sega' }],
    });
    expect((await call(a, 'GET', '/admin/seasons/S1')).json().set.entries).toHaveLength(3);

    // Ajout qui met à jour une carte déjà là, puis remplacement complet.
    const up = await importSetCards(db, 'S1', parse('igdb_id;rarete\n1003;combo\n1005;bonus'), {
      mode: 'add',
      dryRun: false,
      adminId,
    });
    expect(up).toMatchObject({ before: 3, after: 4, added: 1, updated: 1 });
    await importSetCards(db, 'S1', parse('igdb_id;rarete\n1010;boss'), {
      mode: 'replace',
      dryRun: false,
      adminId,
    });
    entries = (await call(a, 'GET', '/admin/seasons/S1')).json().set.entries;
    expect(entries.map((e: { cardId: number }) => e.cardId)).toEqual([10]);
    const { rows: logs } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from moderation_log where details->>'what' = 'set_import'`,
    );
    expect(logs[0]!.n).toBe(3);
    // Une saison lancée refuse l'import.
    await expect(
      importSetCards(db, 'S0', add, { mode: 'add', dryRun: true, adminId }),
    ).rejects.toThrow();
  });
});

import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createSettings, seasons, users, type Db } from '@pixpedia/db';
import {
  adminNotify,
  computeSeasonAwards,
  convertSeasonTokens,
  enqueueSeasonCountdown,
  warnBetaReset,
  freezeCurrentSeries,
  grantSeasonAwards,
  runSeasonLifecycle,
} from './season-lifecycle';
import { createServer } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

/**
 * Vie d'une saison (lot 3b) : en cours, fin des packs (classement calculé, puis versé après
 * vérification), fin de saison (thème gardé par les participants).
 */
describe.skipIf(!url)('Vie d’une saison (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  const log = () => {};
  const sent: string[] = [];
  const notify = async (m: string) => void sent.push(m);

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(sql`truncate users, seasons restart identity cascade`);
    await db.execute(sql`delete from ui_themes`);
  });

  afterAll(async () => {
    await end?.();
  });

  it('début, fin des packs, classement calculé puis versé, thème gardé', async () => {
    const [s] = await db
      .insert(seasons)
      .values({
        code: 'S9',
        number: 9,
        name: 'Test',
        themeSlug: 's9-theme',
        startsAt: new Date('2026-10-01T00:00:00Z'),
        playEndsAt: new Date('2026-11-01T00:00:00Z'),
        endsAt: new Date('2026-11-08T00:00:00Z'),
        status: 'scheduled',
      })
      .returning();
    await db.execute(
      sql`insert into ui_themes (slug, season_id, name) values ('s9-theme', ${s!.id}, 'Test')`,
    );
    const made = await db
      .insert(users)
      .values(
        [1, 2, 3].map((i) => ({
          username: `joueur${i}`,
          email: `j${i}@test.fr`,
          passwordHash: 'x',
          countryCode: 'FR',
          ageConfirmedAt: new Date('2026-09-01'),
          createdAt: new Date('2026-09-01'),
          emailVerifiedAt: new Date('2026-09-01'),
        })) as never,
      )
      .returning({ id: users.id });
    const [a, b, c] = made.map((u) => u.id);
    await db.execute(sql`
      insert into user_seasons (user_id, season_id, tier, packs_opened, completed_at, participant_number) values
        (${a}, ${s!.id}, 40, 200, '2026-10-20T10:00:00Z', 1),
        (${b}, ${s!.id}, 20, 100, '2026-10-21T10:00:00Z', 2),
        (${c}, ${s!.id}, 3, 5, null, null)
    `);
    const settings = createSettings(db, 0);

    // En cours.
    expect(
      await runSeasonLifecycle(db, settings, new Date('2026-10-05'), {
        dryRun: false,
        log,
        notify,
      }),
    ).toEqual({
      S9: 'active',
      announcements: 0,
    });
    // Fin des packs : transition, classement calculé mais pas versé.
    await runSeasonLifecycle(db, settings, new Date('2026-11-02'), { dryRun: false, log, notify });
    const { rows: awards } = await db.execute<{
      user_id: number;
      rank: number;
      title: string;
      granted_at: Date | null;
    }>(
      sql`select user_id, rank, title, granted_at from season_awards where season_id = ${s!.id} order by rank`,
    );
    expect(awards.map((w) => [w.user_id, w.rank, w.title])).toEqual([
      [a, 1, 'Légende S9'],
      [b, 2, 'Légende S9'],
    ]);
    expect(awards.every((w) => w.granted_at === null)).toBe(true);
    // Recalcul possible tant que rien n'est versé.
    expect((await computeSeasonAwards(db, settings, 'S9')).finishers).toBe(2);
    // Versement après vérification : packs collection, titre, carte Holo numérotée.
    expect(await grantSeasonAwards(db, 'S9', new Date('2026-11-03'))).toBe(2);
    const { rows: packs } = await db.execute<{ collection_packs: number }>(
      sql`select collection_packs from user_seasons where user_id = ${a} and season_id = ${s!.id}`,
    );
    expect(packs[0]!.collection_packs).toBe(5);
    const { rows: cos } = await db.execute<{ cosmetic_ref: string }>(
      sql`select cosmetic_ref from user_cosmetics where user_id = ${a} order by cosmetic_ref`,
    );
    expect(cos.map((x) => x.cosmetic_ref)).toEqual(
      expect.arrayContaining(['S9:seasonCardHolo:1', 'S9:title:Légende S9', 'S9:rank:frame']),
    );
    expect(await grantSeasonAwards(db, 'S9', new Date('2026-11-03'))).toBe(0);
    // Fin de saison : thème gardé par les participants seulement.
    await runSeasonLifecycle(db, settings, new Date('2026-11-09'), { dryRun: false, log, notify });
    const { rows: themes } = await db.execute<{ user_id: number }>(
      sql`select user_id from user_ui_themes where theme_slug = 's9-theme' order by user_id`,
    );
    expect(themes.map((t) => t.user_id)).toEqual([a, b]);
    const [after] = await db
      .execute<{ status: string }>(sql`select status from seasons where id = ${s!.id}`)
      .then((r) => r.rows);
    expect(after!.status).toBe('ended');
  });

  it('saison suivante pas programmée à J0 : prolongée d’une semaine, alerte à J−3 une seule fois', async () => {
    await db.execute(sql`truncate seasons restart identity cascade`);
    await db.execute(sql`delete from moderation_log`);
    sent.length = 0;
    const settings = createSettings(db, 0);
    await db.insert(seasons).values([
      {
        code: 'S0',
        number: 0,
        name: 'Bêta',
        themeSlug: 'press-start',
        startsAt: new Date('2026-10-01T00:00:00Z'),
        playEndsAt: new Date('2026-11-01T00:00:00Z'),
        endsAt: new Date('2026-11-08T00:00:00Z'),
        status: 'transition',
      },
      {
        code: 'S1',
        number: 1,
        name: 'Lancement',
        themeSlug: 'press-start',
        startsAt: new Date('2026-11-08T00:00:00Z'),
        playEndsAt: new Date('2027-01-31T00:00:00Z'),
        endsAt: new Date('2027-02-07T00:00:00Z'),
        status: 'ready',
        requiresBetaReset: true,
      },
    ]);
    // J−2 : alerte (une seule fois, même si le job repasse).
    await runSeasonLifecycle(db, settings, new Date('2026-11-06T00:00:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    await runSeasonLifecycle(db, settings, new Date('2026-11-06T00:15:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    expect(sent.filter((m) => m.startsWith('S1 commence'))).toHaveLength(1);
    expect(sent[0]).toMatch(/remise à zéro de la bêta/);

    // J0 : S1 pas programmée, S0 prolongée d'une semaine et S1 décalée d'autant.
    const r = await runSeasonLifecycle(db, settings, new Date('2026-11-08T00:05:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    expect(r.S0).toBe('extended');
    const rows = await db.select().from(seasons).orderBy(seasons.number);
    expect(rows.map((x) => [x.code, x.status, x.endsAt?.toISOString(), x.extendedDays])).toEqual([
      ['S0', 'transition', '2026-11-15T00:00:00.000Z', 7],
      ['S1', 'ready', '2027-02-14T00:00:00.000Z', 0],
    ]);
    expect(rows[1]!.startsAt.toISOString()).toBe('2026-11-15T00:00:00.000Z');

    // Programmée mais remise à zéro pas faite : S1 attend, S0 prolongée encore.
    await db
      .update(seasons)
      .set({ status: 'scheduled' })
      .where(sql`code = 'S1'`);
    const r2 = await runSeasonLifecycle(db, settings, new Date('2026-11-15T00:05:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    expect(r2).toMatchObject({ S0: 'extended' });
    // Remise à zéro faite : S0 se termine et S1 démarre.
    await db
      .update(seasons)
      .set({ betaResetAt: new Date('2026-11-20') })
      .where(sql`code = 'S1'`);
    const r3 = await runSeasonLifecycle(db, settings, new Date('2026-11-22T00:05:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    expect(r3).toMatchObject({ S0: 'ended', S1: 'active' });
  });

  it('fin d’une saison à factions : le camp vainqueur (moyenne par joueur actif) est récompensé', async () => {
    await db.execute(sql`truncate seasons restart identity cascade`);
    const settings = createSettings(db, 0);
    const [s] = await db
      .insert(seasons)
      .values({
        code: 'S2',
        number: 2,
        name: 'CONSOLE WARS',
        themeSlug: 'console-wars',
        startsAt: new Date('2027-04-09T00:00:00Z'),
        playEndsAt: new Date('2027-07-02T00:00:00Z'),
        endsAt: new Date('2027-07-09T00:00:00Z'),
        status: 'transition',
      })
      .returning();
    const made = await db
      .insert(users)
      .values(
        [1, 2, 3].map((i) => ({
          username: `soldat${i}`,
          email: `soldat${i}@test.fr`,
          passwordHash: 'x',
          countryCode: 'FR',
          ageConfirmedAt: new Date('2026-09-01'),
          createdAt: new Date('2026-09-01'),
          emailVerifiedAt: new Date('2026-09-01'),
        })) as never,
      )
      .returning({ id: users.id });
    const [a, b, c] = made.map((u) => u.id);
    await db.execute(sql`
      insert into season_factions (season_id, slug, name, color) values
        (${s!.id}, 'sega', 'Sega', '#1b3f8b'), (${s!.id}, 'nintendo', 'Nintendo', '#e60012')
    `);
    // Nintendo : 2 joueurs, 30 points (15 de moyenne) ; Sega : 1 joueur, 20 points (20) : Sega gagne.
    await db.execute(sql`
      insert into faction_points (season_id, faction_slug, user_id, points, reason) values
        (${s!.id}, 'nintendo', ${a}, 20, 'season_pack'), (${s!.id}, 'nintendo', ${b}, 10, 'season_pack'),
        (${s!.id}, 'sega', ${c}, 20, 'season_pack')
    `);
    sent.length = 0;
    await runSeasonLifecycle(db, settings, new Date('2027-07-10T00:00:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    const { rows } = await db.execute<{ user_id: number; cosmetic_ref: string }>(
      sql`select user_id, cosmetic_ref from user_cosmetics where season_id = ${s!.id} order by cosmetic_ref`,
    );
    expect(rows.every((r) => r.user_id === c)).toBe(true);
    expect(rows.map((r) => r.cosmetic_ref)).toEqual([
      'S2:faction:sega:background',
      'S2:faction:sega:cardBack',
      'S2:title:Vainqueur des CONSOLE WARS',
    ]);
    expect(sent.some((m) => m.includes('le camp Sega gagne'))).toBe(true);
  });

  it('alerte admin : webhook Discord appelé, une erreur réseau ne bloque pas la bascule', async () => {
    const received: string[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(JSON.parse(body).content);
        res.end('ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const logs: string[] = [];
    try {
      await adminNotify(db, { DISCORD_ADMIN_WEBHOOK: `http://127.0.0.1:${port}/` }, (m) =>
        logs.push(m),
      )('S1 lancée.');
      expect(received).toEqual(['S1 lancée.']);
      // Webhook injoignable : noté au journal, sans exception.
      await adminNotify(db, { DISCORD_ADMIN_WEBHOOK: 'http://127.0.0.1:1/' }, (m) => logs.push(m))(
        'S2 lancée.',
      );
      expect(logs.some((l) => l.startsWith('[saisons] webhook admin'))).toBe(true);
    } finally {
      server.close();
    }
  });

  it('fin de saison : jetons restants convertis en éclats (10 = 10), une seule fois ; Pixels perdus', async () => {
    await db.execute(sql`truncate seasons restart identity cascade`);
    const settings = createSettings(db, 0);
    const [s] = await db
      .insert(seasons)
      .values({
        code: 'S4',
        number: 4,
        name: 'Continue',
        themeSlug: 'press-start',
        startsAt: new Date('2027-10-15T00:00:00Z'),
        playEndsAt: new Date('2028-01-07T00:00:00Z'),
        endsAt: new Date('2028-01-14T00:00:00Z'),
        status: 'transition',
      })
      .returning();
    const made = await db
      .insert(users)
      .values(
        [1, 2, 3].map((i) => ({
          username: `jetons${i}`,
          email: `jetons${i}@test.fr`,
          passwordHash: 'x',
          countryCode: 'FR',
          ageConfirmedAt: new Date('2026-09-01'),
          createdAt: new Date('2026-09-01'),
          emailVerifiedAt: new Date('2026-09-01'),
          shards: 100,
        })) as never,
      )
      .returning({ id: users.id });
    const [rich, few, none] = made.map((u) => u.id);
    await db.execute(sql`
      insert into user_seasons (user_id, season_id, tokens, pixels) values
        (${rich}, ${s!.id}, 2345, 400), (${few}, ${s!.id}, 7, 0), (${none}, ${s!.id}, 0, 90)
    `);
    await runSeasonLifecycle(db, settings, new Date('2028-01-15T00:00:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    const { rows } = await db.execute<{
      id: number;
      shards: number;
      tokens: number;
      pixels: number;
    }>(sql`
      select u.id, u.shards, us.tokens, us.pixels from users u
      join user_seasons us on us.user_id = u.id and us.season_id = ${s!.id}
      where u.id in (${rich}, ${few}, ${none}) order by u.id
    `);
    // 2 345 jetons → 2 340 éclats (tranches de 10) ; 7 jetons → rien ; jetons remis à 0.
    expect(rows.map((r) => [r.shards, r.tokens, r.pixels])).toEqual([
      [100 + 2340, 0, 400],
      [100, 0, 0],
      [100, 0, 90],
    ]);
    const { rows: ledger } = await db.execute<{
      user_id: number;
      delta: number;
      reason: string;
    }>(sql`
      select user_id, delta, reason from currency_ledger where ref_id = ${s!.id} and reason = 'season_tokens'
    `);
    expect(ledger).toEqual([{ user_id: rich, delta: 2340, reason: 'season_tokens' }]);
    const { rows: notes } = await db.execute<{ user_id: number; payload: unknown }>(sql`
      select user_id, payload from notifications where kind = 'season_tokens'
    `);
    expect(notes).toEqual([{ user_id: rich, payload: { shards: 2340, tokens: 2345, code: 'S4' } }]);
    expect(sent.some((m) => m.includes('2340 éclats versés à 1 joueurs'))).toBe(true);
    // Une 2e passe ne verse rien.
    expect(await convertSeasonTokens(db, settings, s!, new Date('2028-01-15T00:00:00Z'))).toEqual({
      players: 0,
      shards: 0,
    });
  });

  it('fin d’une saison de combat : cosmétiques du meilleur rang atteint, une seule fois', async () => {
    await db.execute(sql`truncate seasons restart identity cascade`);
    const settings = createSettings(db, 0);
    const [s] = await db
      .insert(seasons)
      .values({
        code: 'S3',
        number: 3,
        name: 'Boss Rush',
        themeSlug: 'press-start',
        startsAt: new Date('2027-07-16T00:00:00Z'),
        playEndsAt: new Date('2027-10-08T00:00:00Z'),
        endsAt: new Date('2027-10-15T00:00:00Z'),
        status: 'transition',
      })
      .returning();
    const made = await db
      .insert(users)
      .values(
        [1, 2, 3, 4].map((i) => ({
          username: `duelliste${i}`,
          email: `duelliste${i}@test.fr`,
          passwordHash: 'x',
          countryCode: 'FR',
          ageConfirmedAt: new Date('2026-09-01'),
          createdAt: new Date('2026-09-01'),
          emailVerifiedAt: new Date('2026-09-01'),
        })) as never,
      )
      .returning({ id: users.id });
    const [legend, gold, bronze, newbie] = made.map((u) => u.id);
    await db.execute(sql`
      insert into duel_ratings (user_id, season_key, rating, peak, games) values
        (${legend}, ${s!.id}, 1700, 1850, 40), (${gold}, ${s!.id}, 1260, 1300, 12),
        (${bronze}, ${s!.id}, 950, 1010, 9), (${newbie}, ${s!.id}, 1900, 1900, 3)
    `);
    await runSeasonLifecycle(db, settings, new Date('2027-10-16T00:00:00Z'), {
      dryRun: false,
      log,
      notify,
    });
    const { rows } = await db.execute<{ user_id: number; cosmetic_ref: string }>(sql`
      select user_id, cosmetic_ref from user_cosmetics where season_id = ${s!.id} order by cosmetic_ref
    `);
    const of = (id: number) => rows.filter((r) => r.user_id === id).map((r) => r.cosmetic_ref);
    expect(of(legend!)).toEqual([
      'S3:duel:legend:badge',
      'S3:duel:legend:cardBack',
      'S3:duel:legend:frame',
      'S3:title:Légende des duels S3',
    ]);
    expect(of(gold!)).toEqual(['S3:duel:gold:badge', 'S3:duel:gold:frame']);
    // Bronze : pas de palier récompensé ; placement pas fini : rien.
    expect(of(bronze!)).toEqual([]);
    expect(of(newbie!)).toEqual([]);
  });

  it('compte à rebours : le lundi après 10 h, une fois par semaine', async () => {
    await db.execute(sql`truncate seasons, bot_webhooks restart identity cascade`);
    await db.insert(seasons).values({
      code: 'S8',
      number: 8,
      name: 'Compte',
      themeSlug: 's8-theme',
      startsAt: new Date('2026-10-01T00:00:00Z'),
      playEndsAt: new Date('2026-11-20T23:00:00Z'),
      endsAt: new Date('2026-11-27T23:00:00Z'),
      status: 'active',
    });
    // Lundi 19/10 à 9 h (Paris) : trop tôt ; mardi : pas le bon jour.
    expect(await enqueueSeasonCountdown(db, new Date('2026-10-19T07:00:00Z'))).toBe(false);
    expect(await enqueueSeasonCountdown(db, new Date('2026-10-20T10:00:00Z'))).toBe(false);
    expect(await enqueueSeasonCountdown(db, new Date('2026-10-19T08:30:00Z'))).toBe(true);
    expect(await enqueueSeasonCountdown(db, new Date('2026-10-19T12:00:00Z'))).toBe(true);
    const { rows } = await db.execute<{ event: string; payload: { daysLeft: number } }>(
      sql`select event, payload from bot_webhooks`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.event).toBe('season_countdown');
    expect(rows[0]!.payload.daysLeft).toBeGreaterThan(30);
  });

  it('remise à zéro de la bêta : message à J−7, une seule fois', async () => {
    await db.execute(
      sql`truncate seasons, bot_webhooks, notifications, moderation_log restart identity cascade`,
    );
    await db.execute(sql`truncate users restart identity cascade`);
    await db.insert(users).values([
      {
        username: 'a',
        email: 'a@t.fr',
        passwordHash: 'x',
        countryCode: 'FR',
        ageConfirmedAt: new Date(),
      },
      {
        username: 'b',
        email: 'b@t.fr',
        passwordHash: 'x',
        countryCode: 'FR',
        ageConfirmedAt: new Date(),
        bannedAt: new Date(),
      },
    ]);
    await db.insert(seasons).values({
      code: 'S1',
      number: 1,
      name: 'Lancement',
      themeSlug: 's1-theme',
      startsAt: new Date('2026-11-16T23:00:00Z'),
      playEndsAt: new Date('2027-02-07T23:00:00Z'),
      status: 'scheduled',
      requiresBetaReset: true,
    });
    // J−8 : rien ; J−6 : une notification par compte non banni, une annonce ; puis plus rien.
    expect(await warnBetaReset(db, new Date('2026-11-08T22:00:00Z'))).toBe(0);
    expect(await warnBetaReset(db, new Date('2026-11-10T10:00:00Z'))).toBe(1);
    expect(await warnBetaReset(db, new Date('2026-11-11T10:00:00Z'))).toBe(0);
    const { rows } = await db.execute(sql`select kind from notifications`);
    expect(rows).toEqual([{ kind: 'beta_reset_soon' }]);
    const { rows: hooks } = await db.execute(sql`select event from bot_webhooks`);
    expect(hooks).toEqual([{ event: 'announcement' }]);
  });

  it('gel de la série : une seule fois, journalisé', async () => {
    await db.execute(sql`truncate series, moderation_log restart identity cascade`);
    await db.execute(
      sql`insert into series (code, name, rarity_params) values ('S0', 'Test', '{}')`,
    );
    const now = new Date('2026-11-16T23:00:00Z');
    expect(await freezeCurrentSeries(db, now, 'S1')).toBe('S0');
    expect(await freezeCurrentSeries(db, now, 'S1')).toBeNull();
    const { rows } = await db.execute(sql`select released_at is not null as frozen from series`);
    expect(rows).toEqual([{ frozen: true }]);
    const { rows: log } = await db.execute(sql`select action, target_id from moderation_log`);
    expect(log).toEqual([{ action: 'series_frozen', target_id: 'S0' }]);
  });
});

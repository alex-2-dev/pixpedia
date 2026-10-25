import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { markProfileUsed } from './services/quests';

const url = process.env.TEST_DATABASE_URL;

/**
 * Quêtes (retours D3, D4) : XP et niveau de compte, une seule récompense par quête, quêtes
 * Discord sur le compte principal seulement, chaîne de saison débloquée par semaine (XP de
 * passe et jetons).
 */
describe.skipIf(!url)('Quêtes (intégration)', () => {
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
      truncate users, seasons, feature_flags, economy_config, discord_accounts, feedback
      restart identity cascade
    `);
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
  const claim = (cookie: string, kind: string, code: string) =>
    app.inject({
      method: 'POST',
      url: '/quests/claim',
      headers: { cookie },
      payload: { kind, code },
    });

  it('quête du jeu : XP de compte une fois, niveau sur le profil', async () => {
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
    );
    const a = await player('Questeur');
    expect((await claim(a.cookie, 'account', 'tutorial')).json()).toEqual({
      error: 'quest_not_done',
    });
    await db.execute(sql`update users set tutorial_duel_done_at = now() where id = ${a.id}`);
    const ok = await claim(a.cookie, 'account', 'tutorial');
    expect(ok.statusCode).toBe(200);
    expect(ok.json().reward).toEqual({ accountXp: 100 });
    expect(ok.json().level).toMatchObject({ level: 2, into: 0, xp: 100 });
    expect((await claim(a.cookie, 'account', 'tutorial')).json()).toEqual({
      error: 'quest_claimed',
    });
    const profile = (
      await app.inject({ url: '/profiles/Questeur', headers: { cookie: a.cookie } })
    ).json();
    expect(profile.level).toBe(2);
  });

  it('quêtes Discord : vérifiées par le serveur, sur le compte principal seulement', async () => {
    const main = await player('Principal');
    const alt = await player('Secondaire');
    await db.execute(
      sql`insert into discord_accounts (discord_id, username) values ('42', 'membre')`,
    );
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('42', ${main.id}, true), ('42', ${alt.id}, false)
    `);
    // /profil servi par le bot (API interne) au membre 42.
    await markProfileUsed(db, '42', now);
    expect((await claim(alt.cookie, 'account', 'discord_profile')).json()).toEqual({
      error: 'quest_primary_only',
    });
    expect((await claim(main.cookie, 'account', 'discord_profile')).statusCode).toBe(200);
    // Bug signalé sur Discord, passé « corrigé » : la quête avance pour le principal.
    expect((await claim(main.cookie, 'account', 'discord_bug')).statusCode).toBe(409);
    await db.execute(sql`
      insert into feedback (kind, message, status, source, discord_user_id)
      values ('bug', 'Crash', 'done', 'discord', '42')
    `);
    expect((await claim(main.cookie, 'account', 'discord_bug')).json().reward).toEqual({
      accountXp: 150,
    });
    const view = (await app.inject({ url: '/quests', headers: { cookie: alt.cookie } })).json();
    expect(view.account.find((q: { code: string }) => q.code === 'discord_link')).toMatchObject({
      done: false,
      secondary: true,
    });
  });

  it('chaîne de saison : semaine par semaine, XP de passe et jetons', async () => {
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_SEASONS', true)`,
    );
    // Lancée il y a 8 jours : semaine 2.
    const { rows } = await db.execute<{ id: number }>(sql`
      insert into seasons (code, number, name, theme_slug, starts_at, play_ends_at, ends_at, status)
      values ('S0', 0, 'PRESS START', 'press-start', ${new Date(now.getTime() - 8 * 86_400_000).toISOString()}::timestamptz,
        '2027-01-01', '2027-01-08', 'active') returning id
    `);
    const sid = rows[0]!.id;
    const a = await player('Saisonnier');
    await db.execute(sql`
      insert into user_seasons (user_id, season_id, packs_opened) values (${a.id}, ${sid}, 10)
    `);
    const view = (await app.inject({ url: '/quests', headers: { cookie: a.cookie } })).json();
    expect(view.season).toMatchObject({ code: 'S0', week: 2, totalWeeks: 12 });
    const byCode = (code: string) =>
      view.season.quests.find((q: { code: string }) => q.code === code);
    expect(byCode('ps_w1_packs')).toMatchObject({ unlocked: true, done: true, progress: 10 });
    expect(byCode('ps_w3_packs')).toMatchObject({ unlocked: false, done: false });
    expect((await claim(a.cookie, 'season', 'ps_w3_packs')).json()).toEqual({
      error: 'quest_locked',
    });
    const ok = (await claim(a.cookie, 'season', 'ps_w1_packs')).json();
    expect(ok.reward).toEqual({ passXp: 60, tokens: 20 });
    const { rows: us } = await db.execute<{ xp: number; tokens: number }>(
      sql`select xp, tokens from user_seasons where user_id = ${a.id}`,
    );
    expect(us[0]).toMatchObject({ xp: 60 });
    expect(Number(us[0]!.tokens)).toBeGreaterThanOrEqual(20);
    expect((await claim(a.cookie, 'season', 'ps_w1_packs')).json()).toEqual({
      error: 'quest_claimed',
    });
  });

  it('fêtes de Pix : set complété depuis le curseur, rien d’ancien au premier appel', async () => {
    const a = await player('Fetard');
    const first = (
      await app.inject({ url: '/pix/celebrations', headers: { cookie: a.cookie } })
    ).json();
    expect(first.items).toEqual([]);
    await db.execute(sql`
      insert into activity (user_id, kind, payload, created_at)
      values (${a.id}, 'set_complete', '{"name":"Super Nintendo"}', ${now.toISOString()}::timestamptz)
    `);
    const since = new Date(now.getTime() - 60_000).toISOString();
    const next = (
      await app.inject({
        url: `/pix/celebrations?since=${encodeURIComponent(since)}`,
        headers: { cookie: a.cookie },
      })
    ).json();
    expect(next.items).toEqual([{ kind: 'set', name: 'Super Nintendo' }]);
  });
});

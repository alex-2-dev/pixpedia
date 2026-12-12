import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { buildApp } from './app';
import { userFaction } from './services/factions';
import { seasonLeaderboard } from './services/season-leaderboard';
import { liftGroupSanction, sanctionGroup, setPrimary } from './services/linked-accounts';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Comptes liés (§25.3.1) : compte principal une fois par saison, classement du principal
 * seulement, sanction grave appliquée à tout le groupe (sessions coupées, connexion refusée).
 */
describe.skipIf(!url)('Comptes liés (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-10-20T08:00:00Z');

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
    app = await buildApp({ db, rateLimit: false, cookieSecure: false, settings, now: () => now });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate users, seasons, feature_flags, economy_config, discord_accounts, moderation_log, bot_webhooks, bot_commands_log restart identity cascade`,
    );
  });

  async function player(name: string) {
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
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { cookie: `${c.name}=${c.value}`, id: res.json().user.id as number, name };
  }
  /** Groupe Discord « 9 » : le premier compte est principal. */
  async function group(...ids: number[]) {
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('9', 'x')`);
    for (const [i, id] of ids.entries()) {
      await db.execute(
        sql`insert into discord_links (discord_id, user_id, is_primary) values ('9', ${id}, ${i === 0})`,
      );
    }
  }
  const season = () =>
    db.execute(sql`
      insert into seasons (code, number, name, theme_slug, starts_at, ends_at, status)
      values ('S1', 1, 'Saison 1', 'arcade', '2026-10-01', '2026-12-01', 'active')
    `);

  it('compte principal : une fois par saison, libre hors saison, forcé par un admin', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await group(a.id, b.id);
    // Hors saison : autant de fois qu'on veut.
    await setPrimary(db, settings, '9', b.id, now);
    await setPrimary(db, settings, '9', a.id, now);
    await season();
    expect(await setPrimary(db, settings, '9', b.id, now)).toMatchObject({ changed: true });
    await expect(setPrimary(db, settings, '9', a.id, now)).rejects.toMatchObject({
      code: 'primary_once_per_season',
    });
    // Un admin peut forcer (avec une raison, journalisée par la route).
    await setPrimary(db, settings, '9', a.id, now, { force: true });
    const { rows } = await db.execute<{ user_id: number }>(
      sql`select user_id from discord_links where is_primary`,
    );
    expect(rows.map((r) => r.user_id)).toEqual([a.id]);
  });

  it('classement : seul le compte principal est classé', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    const c = await player('Chloe');
    await group(a.id, b.id);
    await season();
    await db.execute(sql`
      update users set created_at = '2026-09-01', email_verified_at = '2026-09-01'
    `);
    for (const id of [a.id, b.id, c.id]) {
      await db.execute(sql`
        insert into user_seasons (user_id, season_id, completed_at, participant_number)
        values (${id}, 1, ${new Date('2026-10-10T10:00:00Z')}, ${id})
      `);
    }
    const board = await seasonLeaderboard(db, 1, { requireAccountBeforeStart: true });
    expect(board.entries.map((e) => e.username).sort()).toEqual(['Alice', 'Chloe']);
  });

  it('faction : la même pour tout le groupe, le premier choix s’impose', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await season();
    expect(await userFaction(db, b.id, 1)).toBeNull();
    await db.execute(
      sql`insert into user_factions (user_id, season_id, faction_slug) values (${a.id}, 1, 'rouge')`,
    );
    expect(await userFaction(db, b.id, 1)).toBeNull();
    await group(a.id, b.id);
    expect(await userFaction(db, b.id, 1)).toBe('rouge');
  });

  it('sanction grave : tout le groupe banni, sessions coupées, connexion refusée', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    const other = await player('Chloe');
    await group(a.id, b.id);
    expect(await sanctionGroup(db, other.id, b.id, 'mule', now)).toEqual([a.id, b.id]);
    expect((await app.inject({ url: '/me', headers: { cookie: a.cookie } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/me', headers: { cookie: other.cookie } })).statusCode).toBe(
      200,
    );
    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'alice@test.fr', password: 'mot-de-passe-solide' },
    });
    expect(login.json()).toEqual({ error: 'account_banned' });
    const { rows } = await db.execute<{ action: string }>(sql`select action from moderation_log`);
    expect(rows.map((r) => r.action)).toEqual(['group_ban']);
    await liftGroupSanction(db, other.id, a.id, 'erreur', now);
    const again = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'alice@test.fr', password: 'mot-de-passe-solide' },
    });
    expect(again.statusCode).toBe(200);
  });

  it('back-office : recherche, délier de force, lever un délai, sanctionner, tout journalisé', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    const admin = await player('Admin');
    await db.execute(sql`update users set role = 'admin' where id = ${admin.id}`);
    admin.cookie = `${admin.cookie}; ${await staffCookie(db, admin.id)}`;
    await group(a.id, b.id);
    const call = (method: 'GET' | 'POST', url: string, payload?: object, cookie = admin.cookie) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    // Un joueur n'a accès à rien.
    expect((await call('GET', '/admin/links/search?q=9', undefined, a.cookie)).statusCode).toBe(
      401,
    );
    const found = (await call('GET', '/admin/links/search?q=9')).json().users;
    expect(found.map((u: { username: string }) => u.username).sort()).toEqual(['Alice', 'Bruno']);
    let detail = (await call('GET', `/admin/links/user/${a.id}`)).json();
    expect(detail.discord.members).toHaveLength(2);
    // Raison obligatoire.
    expect(
      (await call('POST', '/admin/links/unlink', { userId: b.id, provider: 'discord' })).statusCode,
    ).toBe(400);
    await call('POST', '/admin/links/unlink', {
      userId: b.id,
      provider: 'discord',
      reason: 'mule',
    });
    detail = (await call('GET', `/admin/links/user/${b.id}`)).json();
    expect(detail.discord).toBeNull();
    const cooldown = detail.cooldowns[0];
    await call('POST', `/admin/links/cooldowns/${cooldown.id}/lift`, { reason: 'erreur' });
    await call('POST', '/admin/links/sanction', { userId: a.id, reason: 'triche' });
    const { rows } = await db.execute<{ action: string }>(
      sql`select action from moderation_log where action <> 'admin_request' order by id`,
    );
    expect(rows.map((r) => r.action)).toEqual([
      'link_force_unlink',
      'link_cooldown_lift',
      'group_ban',
    ]);
    const status = (await call('GET', '/admin/bot/status')).json();
    expect(status).toMatchObject({ online: false, queue: { pending: 1 } });
  });
});

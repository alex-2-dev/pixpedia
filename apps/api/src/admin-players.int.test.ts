import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Joueurs dans le dashboard admin : recherche, fiche complète, renommer, bannir, corriger un
 * solde (journal des monnaies), rôle (admins seulement), connexions notées.
 */
describe.skipIf(!url)('Dashboard admin : joueurs (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-10-20T08:00:00Z');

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
    await db.execute(
      sql`truncate users, moderation_log, discord_accounts, bot_webhooks restart identity cascade`,
    );
  });

  async function player(name: string, role = 'player') {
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
    const id = res.json().user.id as number;
    await db.execute(sql`update users set role = ${role} where id = ${id}`);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    return { id, cookie: `${c.name}=${c.value}` };
  }

  it('recherche, fiche, connexions notées', async () => {
    const a = await player('Alice');
    await player('Bruno');
    const admin = await staffCookie(db, (await player('Admin', 'admin')).id);
    await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0' },
      payload: { email: 'alice@test.fr', password: 'mot-de-passe-solide' },
    });
    const found = (
      await app.inject({ url: '/admin/players?q=ali', headers: { cookie: admin } })
    ).json();
    expect(found.players.map((p: { username: string }) => p.username)).toEqual(['Alice']);
    const sheet = (
      await app.inject({ url: `/admin/players/${a.id}`, headers: { cookie: admin } })
    ).json();
    expect(sheet.user).toMatchObject({ username: 'Alice', shards: expect.any(Number) });
    // Taux de drop par famille de packs (aucun pack ouvert ici).
    expect(sheet.drops).toEqual([]);
    expect(sheet.logins).toMatchObject([{ method: 'password', user_agent: 'Chrome · Android' }]);
    // L'adresse n'est jamais gardée, seulement son empreinte.
    expect(sheet.logins[0].ip_hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('renommer, bannir, corriger un solde : raison obligatoire, journal', async () => {
    const a = await player('Alice');
    const adminId = (await player('Admin', 'admin')).id;
    const admin = await staffCookie(db, adminId);
    const post = (path: string, payload: object) =>
      app.inject({ method: 'POST', url: path, headers: { cookie: admin }, payload });

    expect((await post(`/admin/players/${a.id}/rename`, { username: 'Alicia' })).statusCode).toBe(
      400,
    );
    expect(
      (await post(`/admin/players/${a.id}/rename`, { username: 'Admin', reason: 'pseudo' })).json(),
    ).toEqual({
      error: 'username_taken',
    });
    expect(
      (
        await post(`/admin/players/${a.id}/rename`, {
          username: 'Alicia',
          reason: 'pseudo grossier',
        })
      ).statusCode,
    ).toBe(200);

    // Solde : jamais négatif, une ligne au journal des monnaies.
    const { rows: before } = await db.execute<{ shards: number }>(
      sql`select shards from users where id = ${a.id}`,
    );
    expect(
      (
        await post(`/admin/players/${a.id}/balance`, {
          currency: 'shards',
          delta: -(before[0]!.shards + 1),
          reason: 'test',
        })
      ).json(),
    ).toEqual({ error: 'balance_negative' });
    const ok = await post(`/admin/players/${a.id}/balance`, {
      currency: 'coins',
      delta: 50,
      reason: 'bug du marché',
    });
    expect(ok.json()).toEqual({ ok: true, balance: 50 });
    const ledger = (
      await app.inject({ url: `/admin/players/${a.id}/ledger`, headers: { cookie: admin } })
    ).json();
    expect(ledger.entries[0]).toMatchObject({
      currency: 'coins',
      delta: 50,
      reason: 'admin_correction',
    });

    // Bannir : sessions coupées.
    expect((await post(`/admin/players/${adminId}/ban`, { reason: 'moi-même' })).json()).toEqual({
      error: 'cannot_ban_self',
    });
    await post(`/admin/players/${a.id}/ban`, { reason: 'triche' });
    expect((await app.inject({ url: '/me', headers: { cookie: a.cookie } })).statusCode).toBe(401);
    await post(`/admin/players/${a.id}/unban`, { reason: 'erreur' });

    const { rows } = await db.execute<{ action: string }>(
      sql`select action from moderation_log where action <> 'admin_request' order by id`,
    );
    expect(rows.map((r) => r.action)).toEqual([
      'player_rename',
      'player_balance',
      'player_ban',
      'player_unban',
    ]);
    const sheet = (
      await app.inject({ url: `/admin/players/${a.id}`, headers: { cookie: admin } })
    ).json();
    expect(sheet.sanctions.map((s: { action: string }) => s.action)).toEqual([
      'player_unban',
      'player_ban',
      'player_balance',
      'player_rename',
    ]);
  });

  it('rôles : admins seulement, sessions du dashboard fermées ; modérateur sans soldes', async () => {
    const m = await player('Modo', 'moderator');
    const modo = await staffCookie(db, m.id);
    const target = await player('Cible');
    const balance = await app.inject({
      method: 'POST',
      url: `/admin/players/${target.id}/balance`,
      headers: { cookie: modo },
      payload: { currency: 'coins', delta: 10, reason: 'cadeau' },
    });
    expect(balance.json()).toMatchObject({ error: 'forbidden', permission: 'players.balance' });
    const role = await app.inject({
      method: 'PUT',
      url: `/admin/players/${target.id}/role`,
      headers: { cookie: modo },
      payload: { role: 'admin', reason: 'promotion' },
    });
    expect(role.statusCode).toBe(403);

    const admin = await staffCookie(db, (await player('Admin', 'admin')).id);
    await app.inject({
      method: 'PUT',
      url: `/admin/players/${m.id}/role`,
      headers: { cookie: admin },
      payload: { role: 'player', reason: 'fin de mission' },
    });
    expect(
      (await app.inject({ url: '/admin/reports', headers: { cookie: modo } })).statusCode,
    ).toBe(401);
  });
});

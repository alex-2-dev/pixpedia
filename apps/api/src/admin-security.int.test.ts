import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { permissionFor } from '@pixpedia/shared';
import { buildApp } from './app';
import { totpCode, totpStep } from './auth/totp';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Dashboard admin (partie B) : toute route `/admin/*` a une permission et refuse sans session
 * admin (la session de jeu ne suffit pas) ; connexion avec double authentification ; droits par
 * rôle ; code récent pour les actions sensibles ; journal de chaque modification.
 */
describe.skipIf(!url)('Dashboard admin : sécurité (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');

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
    now = new Date('2026-10-20T08:00:00Z');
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
    return { id, cookie: `${c.name}=${c.value}`, email: `${name.toLowerCase()}@test.fr` };
  }
  const adminRoutes = () =>
    app.routeList.filter(
      (r) =>
        r.url.startsWith('/admin/') && !r.url.startsWith('/admin/auth/') && r.method !== 'HEAD',
    );
  const fill = (u: string) => u.replace(/:(\w+)/g, (_m, k: string) => (/id$/i.test(k) ? '1' : 'X'));

  it('toute route /admin/* a une permission et refuse sans session admin', async () => {
    const routes = adminRoutes();
    expect(routes.length).toBeGreaterThan(60);
    for (const r of routes)
      expect(permissionFor(r.method, r.url), `${r.method} ${r.url}`).not.toBeNull();
    // Session de jeu d'un admin, sans session du dashboard : refusé partout.
    const a = await player('Alice', 'admin');
    for (const r of routes) {
      const method = r.method as 'GET';
      const anon = await app.inject({ method, url: fill(r.url) });
      expect(anon.statusCode, `${r.method} ${r.url}`).toBe(401);
      const game = await app.inject({ method, url: fill(r.url), headers: { cookie: a.cookie } });
      expect(game.statusCode, `${r.method} ${r.url} (session de jeu)`).toBe(401);
    }
    // Lecture seule : aucune écriture.
    const ro = await player('Lecteur', 'readonly');
    const roCookie = await staffCookie(db, ro.id);
    for (const r of routes.filter((x) => x.method !== 'GET')) {
      const res = await app.inject({
        method: r.method as 'POST',
        url: fill(r.url),
        headers: { cookie: roCookie },
        payload: {},
      });
      expect(res.statusCode, `${r.method} ${r.url} (lecture seule)`).toBe(403);
    }
  });

  it('connexion : mot de passe, enrôlement TOTP, codes de secours, déconnexion', async () => {
    const a = await player('Alice', 'admin');
    const login = async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/admin/auth/login',
        payload: { email: a.email, password: 'mot-de-passe-solide' },
      });
      const c = res.cookies.find((x) => x.name === 'pixpedia_admin');
      return { res, cookie: c ? `pixpedia_admin=${c.value}` : '' };
    };
    // Un joueur sans rôle staff : même refus qu'un mauvais mot de passe.
    const p = await player('Paul');
    const refused = await app.inject({
      method: 'POST',
      url: '/admin/auth/login',
      payload: { email: p.email, password: 'mot-de-passe-solide' },
    });
    expect(refused.statusCode).toBe(401);

    const first = await login();
    const res = first.res;
    let cookie = first.cookie;
    expect(res.json()).toMatchObject({ role: 'admin', needsEnroll: true });
    const c = res.cookies.find((x) => x.name === 'pixpedia_admin')!;
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/admin' });
    // Mot de passe seul : pas d'accès.
    expect((await app.inject({ url: '/admin/summary', headers: { cookie } })).statusCode).toBe(401);
    const start = (
      await app.inject({ method: 'POST', url: '/admin/auth/enroll/start', headers: { cookie } })
    ).json();
    expect(start.qrSvg).toContain('<svg');
    expect(start.otpauthUrl).toContain(start.secret);
    const bad = await app.inject({
      method: 'POST',
      url: '/admin/auth/enroll/confirm',
      headers: { cookie },
      payload: { code: '000000' },
    });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({
      method: 'POST',
      url: '/admin/auth/enroll/confirm',
      headers: { cookie },
      payload: { code: totpCode(start.secret, totpStep(now)) },
    });
    const codes = ok.json().recoveryCodes as string[];
    expect(codes).toHaveLength(10);
    expect((await app.inject({ url: '/admin/summary', headers: { cookie } })).statusCode).toBe(200);
    // Le secret est chiffré en base.
    const { rows } = await db.execute<{ secret_enc: string }>(
      sql`select secret_enc from staff_totp`,
    );
    expect(rows[0]!.secret_enc).not.toContain(start.secret);

    await app.inject({ method: 'POST', url: '/admin/auth/logout', headers: { cookie } });
    expect((await app.inject({ url: '/admin/summary', headers: { cookie } })).statusCode).toBe(401);

    // Nouvelle connexion : le même code ne ressert pas, un code de secours une seule fois.
    now = new Date(now.getTime() + 60_000);
    ({ cookie } = await login());
    const verify = (code: string) =>
      app.inject({
        method: 'POST',
        url: '/admin/auth/verify',
        headers: { cookie },
        payload: { code },
      });
    expect((await verify('123456')).statusCode).toBe(401);
    expect((await verify(codes[0]!)).statusCode).toBe(200);
    ({ cookie } = await login());
    expect((await verify(codes[0]!)).statusCode).toBe(401);
    expect((await verify(totpCode(start.secret, totpStep(now)))).statusCode).toBe(200);
    // Session de 8 h.
    now = new Date(now.getTime() + 8 * 3_600_000 + 1000);
    expect((await app.inject({ url: '/admin/summary', headers: { cookie } })).statusCode).toBe(401);
    const { rows: log } = await db.execute<{ action: string }>(
      sql`select action from moderation_log where action like 'admin_%' order by id`,
    );
    expect(log.map((r) => r.action)).toEqual([
      'admin_login_failed',
      'admin_totp_failed',
      'admin_totp_enrolled',
      'admin_logout',
      'admin_totp_failed',
      'admin_login',
      'admin_totp_failed',
      'admin_login',
    ]);
  });

  it('session non vérifiée : 10 minutes, une seule à la fois ; l’enrôlement ferme les autres', async () => {
    const a = await player('Alice', 'admin');
    const login = async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/admin/auth/login',
        payload: { email: a.email, password: 'mot-de-passe-solide' },
      });
      return `pixpedia_admin=${res.cookies.find((x) => x.name === 'pixpedia_admin')!.value}`;
    };
    const first = await login();
    const second = await login();
    const start = (cookie: string) =>
      app.inject({ method: 'POST', url: '/admin/auth/enroll/start', headers: { cookie } });
    // La première tentative est remplacée par la seconde.
    expect((await start(first)).statusCode).toBe(401);
    now = new Date(now.getTime() + 11 * 60_000);
    expect((await start(second)).statusCode).toBe(401);
    // Une session vérifiée ailleurs est fermée quand un nouvel appareil est enrôlé.
    const other = await staffCookie(db, a.id);
    const third = await login();
    const s = (await start(third)).json();
    await app.inject({
      method: 'POST',
      url: '/admin/auth/enroll/confirm',
      headers: { cookie: third },
      payload: { code: totpCode(s.secret, totpStep(now)) },
    });
    expect(
      (await app.inject({ url: '/admin/summary', headers: { cookie: other } })).statusCode,
    ).toBe(401);
    expect(
      (await app.inject({ url: '/admin/summary', headers: { cookie: third } })).statusCode,
    ).toBe(200);
  });

  it('droits par rôle, code récent pour les actions sensibles, journal de chaque modification', async () => {
    const m = await player('Modo', 'moderator');
    const modo = await staffCookie(db, m.id);
    expect(
      (await app.inject({ url: '/admin/reports', headers: { cookie: modo } })).statusCode,
    ).toBe(200);
    // Un modérateur ne change pas l'économie.
    const eco = await app.inject({
      method: 'PUT',
      url: '/admin/flags/FEATURE_MARKET',
      headers: { cookie: modo },
      payload: { enabled: true },
    });
    expect(eco.json()).toMatchObject({ error: 'forbidden', permission: 'config.write' });

    // Sanction d'un groupe : code de moins de 5 minutes exigé.
    const target = await player('Cible');
    await db.execute(
      sql`update admin_sessions set reauth_at = ${new Date(now.getTime() - 10 * 60_000)}`,
    );
    const sanction = () =>
      app.inject({
        method: 'POST',
        url: '/admin/links/sanction',
        headers: { cookie: modo },
        payload: { userId: target.id, reason: 'triche avérée' },
      });
    expect((await sanction()).json()).toEqual({ error: 'reauth_required' });
    await db.execute(sql`update admin_sessions set reauth_at = ${now}`);
    expect((await sanction()).statusCode).toBe(200);
    const { rows } = await db.execute<{
      action: string;
      actor_role: string;
      target_type: string | null;
      details: { route: string; body: { reason: string } };
    }>(sql`select action, actor_role, target_type, details from moderation_log order by id`);
    expect(rows.map((r) => r.action)).toEqual(['group_ban', 'admin_request']);
    expect(rows[1]).toMatchObject({
      actor_role: 'moderator',
      details: { route: '/admin/links/sanction', body: { reason: 'triche avérée' } },
    });
  });
});

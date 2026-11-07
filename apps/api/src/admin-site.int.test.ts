import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, games, type Db } from '@pixpedia/db';
import { buildApp } from './app';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Bêta, statistiques, configuration et journal dans le dashboard : liste d'attente et
 * invitation, plafond de comptes, statut des retours, maintenance, journal filtré et export.
 */
describe.skipIf(!url)(
  'Dashboard admin : bêta, statistiques, configuration, journal (intégration)',
  () => {
    let db: Db;
    let end: () => Promise<void>;
    let app: Awaited<ReturnType<typeof buildApp>>;
    const now = new Date('2026-10-20T08:00:00Z');
    let admin = '';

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
        registrationMode: 'invite',
      });
    });

    afterAll(async () => {
      await app?.close();
      await end?.();
    });

    const register = (name: string, inviteCode?: string) =>
      app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          username: name,
          email: `${name.toLowerCase()}@test.fr`,
          password: 'mot-de-passe-solide',
          countryCode: 'FR',
          ageConfirmed: true,
          termsAccepted: true,
          inviteCode,
        },
      });

    beforeEach(async () => {
      await db.execute(
        sql`truncate users, moderation_log, invite_codes, beta_waitlist, site_settings, feedback, daily_stats restart identity cascade`,
      );
      await db.execute(sql`insert into invite_codes (code, max_uses) values ('PIX-ADMIN1', 1)`);
      const id = (await register('Admin', 'PIX-ADMIN1')).json().user.id as number;
      await db.execute(sql`update users set role = 'admin' where id = ${id}`);
      admin = await staffCookie(db, id);
    });
    const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) =>
      app.inject({
        method,
        url: path,
        headers: { cookie: admin },
        ...(payload ? { payload } : {}),
      });

    it('liste d’attente, invitation, plafond de comptes, désactivation d’un code', async () => {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/beta/waitlist',
            payload: { email: 'Lea@Test.fr' },
          })
        ).json(),
      ).toEqual({
        ok: true,
      });
      await app.inject({
        method: 'POST',
        url: '/beta/waitlist',
        payload: { email: 'lea@test.fr' },
      });
      let o = (await call('GET', '/admin/beta/overview')).json();
      expect(o.waitlist).toHaveLength(1);
      const { code } = (
        await call('POST', `/admin/beta/waitlist/${o.waitlist[0].id}/invite`)
      ).json();
      expect(code).toMatch(/^PIX-[A-Z2-9]{6}$/);
      // Plafond atteint : l'inscription est refusée, même avec un code.
      await call('PUT', '/admin/beta/max-accounts', { maxAccounts: 1 });
      expect((await register('Lea', code)).json()).toEqual({ error: 'beta_full' });
      await call('PUT', '/admin/beta/max-accounts', { maxAccounts: null });
      expect((await register('Lea', code)).statusCode).toBe(201);
      o = (await call('GET', '/admin/beta/overview')).json();
      expect(o.invites.find((i: { code: string }) => i.code === code).used_by).toEqual(['Lea']);
      await db.execute(sql`insert into invite_codes (code, max_uses) values ('PIX-AAAAAA', 5)`);
      await call('POST', '/admin/beta/invites/PIX-AAAAAA/disable');
      expect((await register('Max', 'PIX-AAAAAA')).statusCode).not.toBe(201);
    });

    it('retours : nouveau, en cours, corrigé ; maintenance affichée par le jeu', async () => {
      const { rows } = await db.execute<{ id: number }>(sql`
      insert into feedback (user_id, kind, message) select id, 'bug', 'ça plante' from users limit 1 returning id
    `);
      await call('POST', `/admin/beta/feedback/${rows[0]!.id}/status`, { status: 'in_progress' });
      const { rows: f } = await db.execute<{ status: string }>(sql`select status from feedback`);
      expect(f[0]!.status).toBe('in_progress');

      expect((await app.inject({ url: '/site/notice' })).json()).toEqual({ maintenance: null });
      expect(
        (await call('PUT', '/admin/config/maintenance', { enabled: true, message: '' })).statusCode,
      ).toBe(400);
      await call('PUT', '/admin/config/maintenance', {
        enabled: true,
        message: 'Mise à jour à 22 h.',
      });
      expect((await app.inject({ url: '/site/notice' })).json()).toEqual({
        maintenance: 'Mise à jour à 22 h.',
      });
      // Date de fin : le bandeau disparaît tout seul une fois passée.
      await call('PUT', '/admin/config/maintenance', {
        enabled: true,
        message: 'Dédommagement versé.',
        until: new Date(now.getTime() + 86_400_000).toISOString(),
      });
      expect((await app.inject({ url: '/site/notice' })).json()).toEqual({
        maintenance: 'Dédommagement versé.',
      });
      await call('PUT', '/admin/config/maintenance', {
        enabled: true,
        message: 'Dédommagement versé.',
        until: new Date(now.getTime() - 1000).toISOString(),
      });
      expect((await app.inject({ url: '/site/notice' })).json()).toEqual({ maintenance: null });
      expect((await call('GET', '/admin/config/site')).json().version.app).toBeDefined();
    });

    it('journal : filtres et export CSV ; statistiques recalculées', async () => {
      await call('PUT', '/admin/config/maintenance', { enabled: false, message: '' });
      const found = (await call('GET', '/admin/log/search?actor=admin&action=admin_req')).json();
      expect(found.entries[0]).toMatchObject({
        actor: 'Admin',
        actor_role: 'admin',
        action: 'admin_request',
      });
      const csv = await call('GET', '/admin/log/export.csv?action=admin_request');
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.body).toContain('date;auteur;rôle;action');
      expect(csv.body).toContain('Admin;admin;admin_request');

      await call('POST', '/admin/config/stats-recompute', { days: 3 });
      const stats = (await call('GET', '/admin/stats/daily?days=7')).json();
      expect(stats.metrics.retention_d1).toBe('Rétention J1 (%)');
      expect(stats.points.some((p: { metric: string }) => p.metric === 'new_accounts')).toBe(true);
    });

    it('liste noire et jaquettes neutres : liste, sortie vers la quarantaine', async () => {
      await db.execute(
        sql`truncate games, blocked_games, game_moderation restart identity cascade`,
      );
      await db.insert(games).values([
        { id: 1, name: 'Jeu exclu', slug: 'jeu-exclu', status: 'eligible' },
        { id: 2, name: 'Jaquette', slug: 'jaquette', status: 'eligible' },
      ]);
      const decide = (id: number, action: string) =>
        call('POST', `/admin/games/${id}/decision`, { action, reason: 'test' });
      expect((await decide(1, 'exclude')).json().status).toBe('excluded');
      expect((await decide(2, 'hide_cover')).json().coverHidden).toBe(true);
      const list = (await call('GET', '/admin/moderation/blocklist')).json();
      expect(list.blocked.map((r: { name: string }) => r.name)).toEqual(['Jeu exclu']);
      expect(list.covers.map((r: { name: string }) => r.name)).toEqual(['Jaquette']);
      // Retirée de la liste noire, le jeu n'est pas tiré pour autant : quarantaine.
      expect((await decide(1, 'unblock')).json().status).toBe('quarantine');
      expect((await decide(2, 'show_cover')).json().coverHidden).toBe(false);
      const after = (await call('GET', '/admin/moderation/blocklist')).json();
      expect(after.blocked).toEqual([]);
      expect(after.covers).toEqual([]);
    });
  },
);

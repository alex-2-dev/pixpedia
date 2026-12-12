import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createDb,
  createSettings,
  purgePreregistrations,
  type Db,
  type Mail,
  type Settings,
} from '@pixpedia/db';
import { buildApp } from './app';
import { grantPreregRewards } from './services/preregistration';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Pré-inscription (retours D1) : double opt-in, pseudo réservé, compteur et paliers,
 * désinscription en un clic, récompenses au compte créé (même email ou même Discord),
 * invitations par vague et effacement RGPD.
 */
describe.skipIf(!url)('Pré-inscription (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const now = new Date('2026-10-25T10:00:00Z');
  const sent: Mail[] = [];

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
      publicUrl: 'https://jeu.test/pixpedia',
      mailer: { configured: true, send: async (m) => (sent.push(m), true) },
    });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    sent.length = 0;
    await db.execute(
      sql`truncate users, preregistrations, invite_codes, economy_config restart identity cascade`,
    );
  });

  const prereg = (email: string, username: string, extra: object = {}) =>
    app.inject({
      method: 'POST',
      url: '/preregistration',
      payload: { email, username, consent: true, ...extra },
    });
  const linkIn = (mail: Mail | undefined, path: string) =>
    new RegExp(`${path}\\?jeton=([\\w-]+)`).exec(mail?.text ?? '')?.[1];
  const register = (username: string, email: string, inviteCode?: string) =>
    app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        email,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
        inviteCode,
      },
    });

  it('double opt-in, pseudo réservé, compteur, désinscription', async () => {
    expect((await prereg('a@test.fr', 'Pionnier', { consent: false })).statusCode).toBe(400);
    expect((await prereg('a@test.fr', 'Pionnier', { source: 'discord' })).json()).toEqual({
      ok: true,
    });
    const confirm = linkIn(sent[0], 'preinscription/confirmer');
    expect(confirm).toBeTruthy();
    expect((await app.inject({ url: '/preregistration/stats' })).json().count).toBe(0);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/preregistration/confirm',
          payload: { token: confirm },
        })
      ).json(),
    ).toEqual({ username: 'Pionnier' });
    const stats = (await app.inject({ url: '/preregistration/stats' })).json();
    expect(stats).toMatchObject({ count: 1 });
    expect(stats.tiers.map((t: { count: number }) => t.count)).toEqual([500, 1000, 2500]);
    expect(stats.openedAt).toBeNull();
    // Pseudo réservé pour une autre adresse ; même adresse = même réponse, rien ne change.
    expect((await prereg('b@test.fr', 'pionnier')).json()).toEqual({ error: 'username_reserved' });
    expect((await prereg('a@test.fr', 'Autre')).json()).toEqual({ ok: true });
    const { rows } = await db.execute(sql`select username, source from preregistrations`);
    expect(rows).toEqual([{ username: 'Pionnier', source: 'discord' }]);
    // Inscription au jeu : le pseudo réservé est refusé à quelqu'un d'autre.
    expect((await register('Pionnier', 'c@test.fr')).json()).toEqual({
      error: 'username_reserved',
    });
    // Désinscription en un clic (lien du dernier email).
    const stop = linkIn(sent.at(-1), 'preinscription/desinscription');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/preregistration/unsubscribe',
          payload: { token: stop },
        })
      ).json(),
    ).toEqual({ deleted: true });
    expect((await db.execute(sql`select 1 from preregistrations`)).rows).toHaveLength(0);
  });

  it('récompenses au compte créé avec le même email ou le même Discord', async () => {
    // Paliers abaissés pour le test : 1 pré-inscrit suffit pour le badge et le pack.
    await db.execute(sql`
      insert into economy_config (season_id, key, value, updated_at) values (null, 'preregistration',
        ${JSON.stringify({
          openedAt: null,
          reserveDays: 7,
          purgeMonths: 6,
          tiers: [
            { count: 1, reward: 'badge', label: 'Badge' },
            { count: 1, reward: 'pack', label: 'Pack' },
            { count: 99, reward: 'cardBack', label: 'Dos' },
          ],
        })}::jsonb, now())
    `);
    await prereg('pio@test.fr', 'Pionnier');
    await app.inject({
      method: 'POST',
      url: '/preregistration/confirm',
      payload: { token: linkIn(sent[0], 'preinscription/confirmer') },
    });
    // L'email n'est pas vérifié à l'inscription : sans le code envoyé à cette adresse, le pseudo
    // réservé reste refusé (quelqu'un qui connaîtrait l'email ne peut pas le prendre).
    expect((await register('Pionnier', 'pio@test.fr')).json()).toEqual({
      error: 'username_reserved',
    });
    await db.execute(
      sql`update preregistrations set invite_code = 'PIX-PIO1-0001' where email = 'pio@test.fr'`,
    );
    const res = await register('Pionnier', 'pio@test.fr', 'pix-pio1-0001');
    expect(res.statusCode).toBe(201);
    const id = res.json().user.id as number;
    const { rows: cos } = await db.execute(
      sql`select cosmetic_ref from user_cosmetics where user_id = ${id}`,
    );
    expect(cos).toEqual([{ cosmetic_ref: 'prereg:badge' }]);
    const { rows: me } = await db.execute<{ packs_available: number }>(
      sql`select packs_available from users where id = ${id}`,
    );
    expect(me[0]!.packs_available).toBe(11);
    // Une seule fois ; et par Discord pour une autre pré-inscription.
    expect(await grantPreregRewards(db, settings, id, { email: 'pio@test.fr' }, now)).toEqual([]);
    await db.execute(sql`
      insert into preregistrations (email, username, consent_at, confirmed_at, unsubscribe_token_hash, discord_id)
      values ('d@test.fr', 'ParDiscord', now(), now(), 'x', '777')
    `);
    const other = (await register('Joueur2', 'autre@test.fr')).json().user.id as number;
    expect(await grantPreregRewards(db, settings, other, { discordId: '777' }, now)).toEqual([
      'badge',
      'pack',
    ]);
  });

  it('email seul : récompenses seulement une fois l’email vérifié', async () => {
    await prereg('ver@test.fr', 'Verifie');
    await app.inject({
      method: 'POST',
      url: '/preregistration/confirm',
      payload: { token: linkIn(sent[0], 'preinscription/confirmer') },
    });
    const id = (await register('AutrePseudo', 'ver@test.fr')).json().user.id as number;
    const cosmetics = async () =>
      (await db.execute(sql`select 1 from user_cosmetics where user_id = ${id}`)).rows.length;
    const { rows: before } = await db.execute(
      sql`select rewarded_at from preregistrations where email = 'ver@test.fr'`,
    );
    expect(before).toEqual([{ rewarded_at: null }]);
    expect(await cosmetics()).toBe(0);
    // Vérification de l'email (lien envoyé) : la pré-inscription est récompensée.
    await db.execute(sql`
      insert into email_verifications (token_hash, user_id, email, expires_at)
      values (encode(sha256('vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv'::bytea), 'hex'), ${id}, 'ver@test.fr', now() + interval '1 day')
    `);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/auth/verify-email',
          payload: { token: 'vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv' },
        })
      ).json(),
    ).toEqual({ verified: true });
    const { rows: after } = await db.execute(
      sql`select (rewarded_at is not null) as done from preregistrations where email = 'ver@test.fr'`,
    );
    expect(after).toEqual([{ done: true }]);
  });

  it('dashboard : liste par source, invitations par vague ; effacement RGPD', async () => {
    for (const [i, src] of ['discord', 'twitch', 'pub'].entries()) {
      await prereg(`p${i}@test.fr`, `Pre${i}`, { source: src });
      await app.inject({
        method: 'POST',
        url: '/preregistration/confirm',
        payload: { token: linkIn(sent.at(-1), 'preinscription/confirmer') },
      });
    }
    const adminId = (await register('Admin', 'admin@test.fr')).json().user.id as number;
    await db.execute(sql`update users set role = 'admin' where id = ${adminId}`);
    const cookie = await staffCookie(db, adminId);
    const list = (
      await app.inject({ url: '/admin/beta/preregistrations', headers: { cookie } })
    ).json();
    expect(list.count).toBe(3);
    expect(list.sources).toEqual(
      expect.arrayContaining([
        { source: 'discord', total: 1, confirmed: 1 },
        { source: 'direct', total: 1, confirmed: 1 },
      ]),
    );
    sent.length = 0;
    const wave = await app.inject({
      method: 'POST',
      url: '/admin/beta/preregistrations/invite-wave',
      headers: { cookie },
      payload: { count: 2 },
    });
    expect(wave.json()).toEqual({ invited: 2, sent: 2 });
    expect(sent[0]!.text).toMatch(/inscription\?invitation=PIX-/);
    const { rows: codes } = await db.execute(sql`select count(*)::int as n from invite_codes`);
    expect(codes).toEqual([{ n: 2 }]);

    // Ouverture il y a plus de 6 mois : les pré-inscriptions sans compte sont effacées.
    await db.execute(sql`
      insert into economy_config (season_id, key, value, updated_at) values (null, 'preregistration',
        ${JSON.stringify({ openedAt: '2026-01-01T00:00:00Z', reserveDays: 7, purgeMonths: 6, tiers: [] })}::jsonb, now())
      on conflict (coalesce(season_id, 0), key) do update set value = excluded.value
    `);
    expect(await purgePreregistrations(db, settings, now)).toEqual({ deleted: 3 });
  });
});

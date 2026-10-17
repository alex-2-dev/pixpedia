import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createSettings, type Db, type Settings } from '@pixpedia/db';
import { buildApp } from './app';

const url = process.env.TEST_DATABASE_URL;

/**
 * Comptes Discord et Twitch (lot 5, §25.3) : liaison depuis les réglages, connexion par un
 * compte lié, état à usage unique, compte déjà lié ailleurs. Le fournisseur est simulé.
 */
describe.skipIf(!url)('OAuth Discord / Twitch (intégration)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  /** Compte Discord renvoyé par le faux fournisseur. */
  let discordAccount = { id: '111', username: 'alice_dc', global_name: 'Alice DC' };
  const calls: string[] = [];

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    settings = createSettings(db, 0);
    const fake = (async (input: string, init?: { body?: string }) => {
      calls.push(input);
      if (input.endsWith('/oauth2/token')) {
        const body = new URLSearchParams(init?.body ?? '');
        if (body.get('code') !== 'bon-code') return new Response('{}', { status: 400 });
        expect(body.get('redirect_uri')).toBe(
          'https://jeu.test/pixpedia/api/auth/oauth/discord/callback',
        );
        return Response.json({ access_token: 'jeton' });
      }
      if (input === 'https://discord.com/api/users/@me') return Response.json(discordAccount);
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      publicUrl: 'https://jeu.test/pixpedia',
      oauth: { credentials: { discord: { clientId: 'cid', clientSecret: 'secret' } }, fetch: fake },
    });
  });

  afterAll(async () => {
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate users, feature_flags, oauth_states restart identity cascade`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
    );
    discordAccount = { id: '111', username: 'alice_dc', global_name: 'Alice DC' };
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
    return { cookie: `${c.name}=${c.value}`, id: res.json().user.id as number };
  }
  /**
   * Départ vers le fournisseur : renvoie l'état placé dans l'adresse d'autorisation, avec le
   * cookie d'état posé dans le navigateur (à renvoyer au retour).
   */
  async function start(mode: 'link' | 'login', cookie?: string) {
    const res = await app.inject({
      method: 'GET',
      url: `/auth/oauth/discord/start?mode=${mode}`,
      headers: cookie ? { cookie } : {},
    });
    expect(res.statusCode).toBe(302);
    const to = new URL(res.headers.location as string);
    expect(to.origin + to.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(to.searchParams.get('client_id')).toBe('cid');
    const state = to.searchParams.get('state')!;
    const sc = res.cookies.find((c) => c.name === 'pixpedia_oauth_state')!;
    expect(sc.value).toBe(state);
    expect(sc.httpOnly).toBe(true);
    return state;
  }
  /** Retour du fournisseur dans le navigateur qui a lancé la demande (cookie d'état). */
  const callback = (state: string, code = 'bon-code', cookie?: string, browserState = state) =>
    app.inject({
      method: 'GET',
      url: `/auth/oauth/discord/callback?code=${code}&state=${state}`,
      headers: {
        cookie: [cookie, browserState ? `pixpedia_oauth_state=${browserState}` : null]
          .filter(Boolean)
          .join('; '),
      },
    });

  it('fournisseurs proposés : seulement ceux configurés', async () => {
    expect((await app.inject({ url: '/auth/oauth/providers' })).json()).toMatchObject({
      providers: ['discord'],
    });
    expect((await app.inject({ url: '/auth/oauth/twitch/start' })).headers.location).toBe(
      'https://jeu.test/pixpedia/connexion?oauth=oauth_unavailable',
    );
  });

  it('liaison puis connexion par Discord ; état à usage unique', async () => {
    const a = await player('Alice');
    // Connexion avant liaison : refusée (pas d'inscription par Discord).
    let res = await callback(await start('login'));
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/connexion?oauth=oauth_not_linked');

    const state = await start('link', a.cookie);
    res = await callback(state, 'bon-code', a.cookie);
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/reglages?liaison=discord');
    // Rejouer le même état : refusé.
    res = await callback(state, 'bon-code', a.cookie);
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/reglages?liaison=oauth_state');
    const links = await app.inject({ url: '/me/links', headers: { cookie: a.cookie } });
    expect(links.json().links).toMatchObject([
      { provider: 'discord', available: true, username: 'Alice DC' },
    ]);

    // Connexion : session ouverte pour Alice.
    res = await callback(await start('login'));
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/');
    const cookie = res.cookies.find((c) => c.name === 'pixpedia_session')!;
    const me = await app.inject({
      url: '/me',
      headers: { cookie: `${cookie.name}=${cookie.value}` },
    });
    expect(me.json().username).toBe('Alice');

    // Code refusé par Discord : erreur lisible, pas de session.
    res = await callback(await start('login'), 'mauvais');
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/connexion?oauth=oauth_failed');
    expect(res.cookies.find((c) => c.name === 'pixpedia_session')).toBeUndefined();

    // Délier : la connexion par Discord ne marche plus.
    await app.inject({ method: 'DELETE', url: '/me/links/discord', headers: { cookie: a.cookie } });
    res = await callback(await start('login'));
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/connexion?oauth=oauth_not_linked');
  });

  it('anti-CSRF : retour dans un autre navigateur ou pour un autre compte refusé', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    // Alice lance une liaison et envoie l'adresse à Bruno : sans le cookie d'état, refusé.
    const state = await start('link', a.cookie);
    let res = await callback(state, 'bon-code', b.cookie, '');
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/reglages?liaison=oauth_state');
    // Même avec le cookie d'état, la liaison doit revenir au compte qui l'a demandée.
    const state2 = await start('link', a.cookie);
    res = await callback(state2, 'bon-code', b.cookie);
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/reglages?liaison=oauth_state');
    const links = await app.inject({ url: '/me/links', headers: { cookie: a.cookie } });
    expect(links.json().links[0].username).toBeNull();
    // Connexion lancée ailleurs (pas de cookie d'état) : refusée.
    res = await callback(await start('login'), 'bon-code', undefined, '');
    expect(res.headers.location).toBe('https://jeu.test/pixpedia/connexion?oauth=oauth_state');
  });

  it('un compte Discord ne se lie qu’à un seul compte Pixpedia', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await callback(await start('link', a.cookie), 'bon-code', a.cookie);
    const res = await callback(await start('link', b.cookie), 'bon-code', b.cookie);
    expect(res.headers.location).toBe(
      'https://jeu.test/pixpedia/reglages?liaison=oauth_linked_elsewhere',
    );
    // Liaison sans être connecté : refusée dès le départ.
    const anon = await app.inject({ url: '/auth/oauth/discord/start?mode=link' });
    expect(anon.headers.location).toBe(
      'https://jeu.test/pixpedia/reglages?liaison=unauthenticated',
    );
  });
});

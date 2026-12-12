import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  games,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { DEFAULT_RARITY_PARAMS, FAMILY_KEYS, RARITY_KEYS } from '@pixpedia/shared';
import sharp from 'sharp';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Communauté (lot 5, `FEATURE_COMMUNITY`) : profils publics, confidentialité, vitrine,
 * comparaison, amis, blocage, notifications, fil, clans. Cartes : 5 par rareté.
 */
describe.skipIf(!url)('Communauté (intégration, FEATURE_COMMUNITY)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');
  const ids: number[] = [];

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
    await db.execute(
      sql`truncate users, seasons, events, draw_pool, draw_pool_counts, pack_types, cards, series, games, feature_flags, economy_config restart identity cascade`,
    );
    const [s] = await db
      .insert(series)
      .values({ code: 'T0', name: 'Test', rarityParams: DEFAULT_RARITY_PARAMS })
      .returning();
    for (const [ri, rarity] of RARITY_KEYS.entries()) {
      for (let n = 1; n <= 5; n++) {
        const id = ri * 100 + n;
        ids.push(id);
        await db.insert(games).values({
          id,
          name: `${rarity} ${n}`,
          slug: `jeu-${id}`,
          isKnown: true,
          status: 'eligible',
        });
        await db.insert(cards).values({
          id,
          seriesId: s!.id,
          gameId: id,
          number: id,
          rarity,
          scoreAtPrint: 0,
          atk: 50,
          def: 50,
          hp: 50,
          spd: 50,
          family: FAMILY_KEYS[n % 6]!,
        });
      }
    }
    settings = createSettings(db, 0);
    app = await buildApp({ db, rateLimit: false, cookieSecure: false, settings, now: () => now });
  });

  afterAll(async () => {
    await settleAchievements();
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await settleAchievements();
    await db.execute(sql`truncate users, feature_flags restart identity cascade`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
    );
    now = new Date('2026-10-20T08:00:00Z');
  });

  async function player(name: string, cardIds: number[] = []) {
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
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    const id = res.json().user.id as number;
    for (const cardId of cardIds) {
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, quantity)
        values (${id}, ${cardId}, 'normal', false, 1)
      `);
    }
    return { cookie: `${c.name}=${c.value}`, id, name };
  }
  const call = (
    cookie: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url: path,
      headers: { cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
  const copiesOf = async (userId: number) =>
    (
      await db.execute<{ id: number }>(
        sql`select id from user_cards where user_id = ${userId} order by card_id`,
      )
    ).rows.map((r) => Number(r.id));
  const baseProfile = {
    avatar: 'ghost',
    avatarColor: '#A05CFF',
    titleRef: null,
    privacy: 'public',
    hideActivity: false,
    showcase: [] as number[],
  };

  it('lot coupé : pas de profil', async () => {
    const a = await player('Alice');
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_COMMUNITY'`);
    expect((await call(a.cookie, 'GET', '/profiles/Alice')).statusCode).toBe(404);
  });

  it('profil public : avatar, titre, vitrine de 6 au plus, stats et comparaison', async () => {
    const a = await player('Alice', [1, 2, 3, 501, 502]);
    const b = await player('Bruno', [1, 4]);
    const copies = await copiesOf(a.id);
    let res = await call(a.cookie, 'PUT', '/me/profile', {
      ...baseProfile,
      titleRef: 'earned:legend-hunter',
      showcase: [copies[4], copies[3]],
    });
    expect(res.statusCode).toBe(200);
    // Un titre pas encore gagné, un avatar inconnu, l'exemplaire d'un autre : refusés.
    res = await call(a.cookie, 'PUT', '/me/profile', {
      ...baseProfile,
      titleRef: 'earned:pantheon',
    });
    expect(res.json().error).toBe('title_locked');
    res = await call(a.cookie, 'PUT', '/me/profile', { ...baseProfile, avatar: 'S9:avatar:1' });
    expect(res.json().error).toBe('avatar_locked');
    const bCopies = await copiesOf(b.id);
    res = await call(a.cookie, 'PUT', '/me/profile', { ...baseProfile, showcase: bCopies });
    expect(res.json().error).toBe('showcase_not_owned');
    res = await call(a.cookie, 'PUT', '/me/profile', {
      ...baseProfile,
      // 12 emplacements au plus dans le schéma (abonné Pixpedia+) ; 6 pour les autres (409).
      showcase: [...copies, ...copies, ...copies],
    });
    expect(res.statusCode).toBe(400);

    const view = (await call(b.cookie, 'GET', '/profiles/alice')).json();
    expect(view.visibility).toBe('full');
    expect(view.avatar).toBe('ghost');
    expect(view.title).toBe('Chasseur de légendes');
    expect(view.stats).toMatchObject({ cards: 5, hof: 2 });
    expect(view.showcase.map((c: { cardId: number }) => c.cardId)).toEqual([502, 501]);
    expect(view.comparison).toEqual({ theyHaveYouMiss: 4, youHaveTheyMiss: 1 });
    const missing = (await call(b.cookie, 'GET', '/profiles/Alice/missing')).json();
    expect(missing.cards.map((c: { cardId: number }) => c.cardId)).toEqual([501, 502, 2, 3]);
    expect((await call(b.cookie, 'GET', '/profiles/Personne')).statusCode).toBe(404);
  });

  it('confidentialité : privé = carte de visite seulement', async () => {
    const a = await player('Alice', [1]);
    const b = await player('Bruno');
    await call(a.cookie, 'PUT', '/me/profile', { ...baseProfile, privacy: 'private' });
    const view = (await call(b.cookie, 'GET', '/profiles/Alice')).json();
    expect(view.visibility).toBe('card');
    expect(view.showcase).toBeUndefined();
    expect(view.stats).toBeUndefined();
    expect((await call(b.cookie, 'GET', '/profiles/Alice/missing')).statusCode).toBe(404);
    expect((await call(a.cookie, 'GET', '/profiles/Alice')).json().visibility).toBe('full');
  });

  it('retour #6 : amis des autres comptes du même Discord proposés sur ce compte', async () => {
    const main = await player('Boubou');
    const alt = await player('Boubou2');
    const g2 = await player('Gaston');
    const déjà = await player('Dede');
    const bloqué = await player('Bloque');
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('77', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('77', ${main.id}, true), ('77', ${alt.id}, false)
    `);
    for (const f of [g2, déjà, bloqué]) {
      await call(main.cookie, 'POST', `/friends/${f.name}`);
      await call(f.cookie, 'POST', `/friends/${main.name}/accept`);
    }
    await call(alt.cookie, 'POST', `/friends/${déjà.name}`);
    await call(alt.cookie, 'POST', `/blocks/${bloqué.name}`);
    const view = (await call(alt.cookie, 'GET', '/friends')).json();
    expect(
      view.fromLinked.map((f: { username: string; via: string }) => [f.username, f.via]),
    ).toEqual([['Gaston', 'Boubou']]);
    // Le compte principal n'a rien à reprendre du second (qui n'a pas d'ami accepté).
    expect((await call(main.cookie, 'GET', '/friends')).json().fromLinked).toEqual([]);
    // Sans Discord : rien.
    expect((await call(g2.cookie, 'GET', '/friends')).json().fromLinked).toEqual([]);
  });

  it('amis : demande, notification, acceptation, suppression', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    expect((await call(a.cookie, 'POST', '/friends/bruno')).json()).toEqual({ status: 'pending' });
    expect((await call(a.cookie, 'POST', '/friends/Alice')).json().error).toBe('friend_self');
    let notes = (await call(b.cookie, 'GET', '/me/notifications')).json();
    expect(notes.unread).toBe(1);
    expect(notes.items[0]).toMatchObject({ kind: 'friend_request', payload: { from: 'Alice' } });
    let list = (await call(b.cookie, 'GET', '/friends')).json();
    expect(list.incoming.map((f: { username: string }) => f.username)).toEqual(['Alice']);
    expect((await call(b.cookie, 'GET', '/profiles/Alice')).json().friend).toBe('incoming');
    // Accepter ; la demande ne compte plus comme non lue, Alice est prévenue.
    expect((await call(b.cookie, 'POST', '/friends/Alice/accept')).json()).toEqual({
      status: 'accepted',
    });
    expect((await call(b.cookie, 'GET', '/me/notifications/unread')).json().unread).toBe(0);
    notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items[0]).toMatchObject({ kind: 'friend_accepted', payload: { from: 'Bruno' } });
    await call(a.cookie, 'POST', '/me/notifications/read');
    expect((await call(a.cookie, 'GET', '/me/notifications/unread')).json().unread).toBe(0);
    list = (await call(a.cookie, 'GET', '/friends')).json();
    expect(list.friends.map((f: { username: string }) => f.username)).toEqual(['Bruno']);
    expect((await call(a.cookie, 'POST', '/friends/Bruno')).json().error).toBe('already_friends');
    // Profil réservé aux amis : visible par Bruno, plus après la suppression.
    await call(a.cookie, 'PUT', '/me/profile', { ...baseProfile, privacy: 'friends' });
    expect((await call(b.cookie, 'GET', '/profiles/Alice')).json().visibility).toBe('full');
    await call(b.cookie, 'DELETE', '/friends/Alice');
    expect((await call(b.cookie, 'GET', '/profiles/Alice')).json().visibility).toBe('card');
  });

  it('demandes croisées : la seconde vaut acceptation ; plafond de 200', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await call(a.cookie, 'POST', '/friends/Bruno');
    expect((await call(b.cookie, 'POST', '/friends/Alice')).json()).toEqual({
      status: 'accepted',
    });
    const c = await player('Chloe');
    await db.execute(sql`
      insert into users (username, email, password_hash, country_code, age_confirmed_at)
      select 'ami' || n, 'ami' || n || '@test.fr', 'x', 'FR', now() from generate_series(1, 200) n
    `);
    await db.execute(sql`
      insert into friendships (user_low, user_high, status, requested_by)
      select ${c.id}, u.id, 'accepted', ${c.id} from users u where u.username like 'ami%'
    `);
    expect((await call(a.cookie, 'POST', '/friends/Chloe')).json().error).toBe(
      'friends_full_other',
    );
  });

  it('blocage : profil, recherche, demande et défi impossibles', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await call(a.cookie, 'POST', '/friends/Bruno');
    await call(b.cookie, 'POST', '/friends/Alice/accept');
    await call(a.cookie, 'POST', '/blocks/Bruno');
    expect((await call(a.cookie, 'GET', '/friends')).json()).toMatchObject({
      friends: [],
      blocked: ['Bruno'],
    });
    expect((await call(b.cookie, 'GET', '/profiles/Alice')).statusCode).toBe(404);
    expect((await call(b.cookie, 'POST', '/friends/Alice')).statusCode).toBe(404);
    expect((await call(b.cookie, 'GET', '/players/search?q=ali')).json().players).toEqual([]);
    await call(a.cookie, 'DELETE', '/blocks/Bruno');
    expect((await call(b.cookie, 'GET', '/players/search?q=ali')).json().players).toEqual([
      {
        username: 'Alice',
        avatar: 'logo',
        avatarColor: '#4FE3D1',
        avatarImage: null,
        friend: 'none',
      },
    ]);
  });

  it('fil : tirages, set terminé, réactions, fil global et activité masquée', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    await call(a.cookie, 'POST', '/friends/Bruno');
    await call(b.cookie, 'POST', '/friends/Alice/accept');
    // Un set de 2 cartes que la révélation d'Alice termine (voir `recordReveal`).
    const [set] = (
      await db.execute<{ id: number }>(sql`
        insert into sets (series_id, type, key, name, total)
        values ((select max(id) from series), 'platform', 'mini', 'Mini', 2) returning id
      `)
    ).rows;
    await db.execute(
      sql`insert into set_cards (set_id, card_id) values (${set!.id}, 1), (${set!.id}, 501)`,
    );
    await db.execute(
      sql`insert into user_cards (user_id, card_id, finish, is_bound) values (${a.id}, 1, 'normal', false), (${a.id}, 501, 'holo', false)`,
    );
    const { recordReveal } = await import('./services/activity');
    await recordReveal(
      db,
      a.id,
      [
        { cardId: 501, rarity: 'hof', finish: 'holo', isNew: true },
        { cardId: 1, rarity: 'starter', finish: 'normal', isNew: true },
      ],
      now,
    );
    await recordReveal(
      db,
      a.id,
      [{ cardId: 1, rarity: 'starter', finish: 'normal', isNew: true }],
      now,
    );

    let f = (await call(b.cookie, 'GET', '/feed?scope=friends')).json();
    expect(f.items.map((i: { kind: string }) => i.kind)).toEqual(['set_complete', 'drop_hof']);
    expect(f.items[0].payload.name).toBe('Mini');
    expect(f.items[1].card.cardId).toBe(501);
    const hof = f.items[1].id as number;

    // Réactions : une par joueur (la dernière gagne), jamais sur sa propre entrée.
    await call(b.cookie, 'POST', `/feed/${hof}/react`, { reaction: 'fire' });
    await call(b.cookie, 'POST', `/feed/${hof}/react`, { reaction: 'crown' });
    expect(
      (await call(a.cookie, 'POST', `/feed/${hof}/react`, { reaction: 'gg' })).json().error,
    ).toBe('react_self');
    expect(
      (await call(b.cookie, 'POST', `/feed/${hof}/react`, { reaction: 'lol' })).statusCode,
    ).toBe(400);
    f = (await call(a.cookie, 'GET', '/feed?scope=friends')).json();
    expect(f.items[1].reactions).toEqual({ crown: 1 });
    // Alice est prévenue une seule fois (le changement de réaction ne renotifie pas).
    const notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    const reacts = notes.items.filter((n: { kind: string }) => n.kind === 'reaction');
    expect(reacts).toHaveLength(1);
    expect(reacts[0].payload).toMatchObject({
      from: 'Bruno',
      reaction: 'fire',
      card: 'hof 1',
    });
    expect((await call(b.cookie, 'GET', '/feed?scope=friends')).json().items[1].mine).toBe('crown');

    // Une entrée hors de ses fils (set terminé d'une inconnue) : pas de réaction possible.
    const stranger = await player('Dora');
    const setEntry = f.items[0].id as number;
    expect(
      (await call(stranger.cookie, 'POST', `/feed/${setEntry}/react`, { reaction: 'gg' }))
        .statusCode,
    ).toBe(404);

    // Global : seulement Boss final et Hall of Fame, sans les joueurs qui masquent leur activité.
    const c = await player('Chloe');
    f = (await call(c.cookie, 'GET', '/feed?scope=global')).json();
    expect(f.items.map((i: { kind: string }) => i.kind)).toEqual(['drop_hof']);
    await call(a.cookie, 'PUT', '/me/profile', { ...baseProfile, hideActivity: true });
    expect((await call(c.cookie, 'GET', '/feed?scope=global')).json().items).toEqual([]);
    // Un joueur bloqué disparaît du fil.
    await call(a.cookie, 'PUT', '/me/profile', baseProfile);
    await call(c.cookie, 'POST', '/blocks/Alice');
    expect((await call(c.cookie, 'GET', '/feed?scope=global')).json().items).toEqual([]);
  });

  it('photo de profil : une carte possédée, ou une image importée validée par un admin', async () => {
    const a = await player('Alice', [501]);
    const b = await player('Bruno');
    const [copy] = await copiesOf(a.id);
    // Carte d'un autre joueur ou carte absente : refusées.
    expect(
      (
        await call(a.cookie, 'PUT', '/me/profile', {
          ...baseProfile,
          avatarSource: 'card',
          avatarCopyId: 999999,
        })
      ).json().error,
    ).toBe('avatar_card_not_owned');
    await call(a.cookie, 'PUT', '/me/profile', {
      ...baseProfile,
      avatarSource: 'card',
      avatarCopyId: copy,
    });
    // Pas de jaquette dans ces données de test : la vue reste cohérente (image nulle ou URL).
    let view = (await call(b.cookie, 'GET', '/profiles/Alice')).json();
    expect(view.avatar).toBe('ghost');

    // Image importée : ré-encodée en WebP 256 px.
    const png = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#ff8a3d' },
    })
      .png()
      .toBuffer();
    const up = await call(a.cookie, 'POST', '/me/avatar', {
      image: `data:image/png;base64,${png.toString('base64')}`,
    });
    expect(up.statusCode).toBe(200);
    const { id, url } = up.json();
    expect(url).toBe(`/avatars/${id}`);
    // En attente : visible par Alice, pas par Bruno (qui voit encore l'ancienne photo).
    expect((await call(a.cookie, 'GET', '/profiles/Alice')).json().avatarImage).toBe(url);
    view = (await call(b.cookie, 'GET', '/profiles/Alice')).json();
    expect(view.avatarImage).not.toBe(url);
    expect((await call(b.cookie, 'GET', url)).statusCode).toBe(404);
    const own = await call(a.cookie, 'GET', url);
    expect(own.headers['content-type']).toBe('image/webp');
    expect((await sharp(own.rawPayload).metadata()).width).toBe(256);

    // Pas une image, ou un faux type : refusé.
    expect(
      (await call(a.cookie, 'POST', '/me/avatar', { image: 'data:image/png;base64,AAAA' })).json()
        .error,
    ).toBe('avatar_invalid');
    expect(
      (await call(a.cookie, 'POST', '/me/avatar', { image: 'data:text/html;base64,PGI+' })).json()
        .error,
    ).toBe('avatar_invalid');

    // Validation par un admin : publique.
    const admin = await player('Admin');
    await db.execute(sql`update users set role = 'admin' where id = ${admin.id}`);
    admin.cookie = `${admin.cookie}; ${await staffCookie(db, admin.id)}`;
    expect((await call(a.cookie, 'GET', '/admin/avatars')).statusCode).toBe(401);
    const pending = (await call(admin.cookie, 'GET', '/admin/avatars')).json().avatars;
    expect(pending).toMatchObject([{ id, username: 'Alice' }]);
    await call(admin.cookie, 'POST', `/admin/avatars/${id}`, { approve: true });
    expect((await call(b.cookie, 'GET', '/profiles/Alice')).json().avatarImage).toBe(url);
    expect((await call(b.cookie, 'GET', url)).statusCode).toBe(200);
    // Elle apparaît partout (amis, fil, clan) : ici dans la recherche de joueurs.
    expect(
      (await call(b.cookie, 'GET', '/players/search?q=ali')).json().players[0].avatarImage,
    ).toBe(url);

    // Retirée ensuite (refus) : retour à l'avatar pixel, Alice est prévenue.
    await call(admin.cookie, 'POST', `/admin/avatars/${id}`, { approve: false });
    view = (await call(b.cookie, 'GET', '/profiles/Alice')).json();
    expect(view.avatarImage).toBeNull();
    expect((await call(b.cookie, 'GET', url)).statusCode).toBe(404);
    const notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items[0].kind).toBe('avatar_rejected');
    expect((await call(a.cookie, 'GET', '/me/profile')).json().avatarSource).toBe('icon');
  });
});

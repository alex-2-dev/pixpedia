import { randomUUID } from 'node:crypto';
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
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { runEventLifecycle } from '@pixpedia/db';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Événements (lot 7, `FEATURE_EVENTS`, §18.10) : planificateur (création, liste de contrôle,
 * validation par un admin, programmation, verrou, export / import), cycle de vie, pronostics.
 */
describe.skipIf(!url)('Événements (intégration, FEATURE_EVENTS)', () => {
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
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      now: () => now,
    });
  });

  afterAll(async () => {
    await settleAchievements();
    await app?.close();
    await end?.();
  });

  beforeEach(async () => {
    await settleAchievements();
    await db.execute(
      sql`truncate users, feature_flags, economy_config, events, moderation_log, discord_accounts restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_EVENTS', true)`,
    );
    now = new Date('2026-10-20T08:00:00Z');
  });

  /** Joueur inscrit il y a 30 jours ; `cards` : [carte, quantité, options] par ligne. */
  async function player(
    name: string,
    cards: [number, number, { isBound?: boolean; finish?: string }?][] = [],
    ageDays = 30,
  ) {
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
    await db.execute(
      sql`update users set created_at = ${new Date(now.getTime() - ageDays * 86_400_000)} where id = ${id}`,
    );
    for (const [cardId, quantity, opts] of cards) {
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, quantity)
        values (${id}, ${cardId}, ${opts?.finish ?? 'normal'}, ${opts?.isBound ?? false}, ${quantity})
      `);
    }
    return { cookie: `${c.name}=${c.value}`, id, name };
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

  const admin = async (name: string) => {
    const p = await player(name);
    await db.execute(sql`update users set role = 'admin' where id = ${p.id}`);
    return { ...p, cookie: `${p.cookie}; ${await staffCookie(db, p.id)}` };
  };
  const at = (s: string) => new Date(s).toISOString();
  /** Un événement esport complet : 2 matchs, 2 collections de 2 équipes avec visuel, annonces. */
  async function fullEsport(a: { cookie: string }, code = 'WORLDS') {
    expect(
      (
        await call(a.cookie, 'POST', '/admin/events', {
          code,
          name: 'Worlds 2026',
          type: 'esport',
          startsAt: at('2026-10-25T10:00:00Z'),
          endsAt: at('2026-11-08T22:00:00Z'),
        })
      ).statusCode,
    ).toBe(201);
    await call(a.cookie, 'PUT', `/admin/events/${code}/matches`, {
      matches: [
        {
          phase: 'Quarts',
          startsAt: at('2026-10-26T15:00:00Z'),
          teamA: 'Rouges',
          teamB: 'Bleus',
          outsider: 'b',
        },
        {
          phase: 'Finale',
          startsAt: at('2026-11-08T15:00:00Z'),
          teamA: 'Verts',
          teamB: 'Jaunes',
          outsider: null,
        },
      ],
    });
    await call(a.cookie, 'PUT', `/admin/events/${code}/collections`, {
      collections: [
        {
          name: 'Groupe A',
          cards: [
            { name: 'Rouges', artworkRef: 'rouges.png' },
            { name: 'Bleus', artworkRef: 'bleus.png' },
          ],
        },
        {
          name: 'Groupe B',
          cards: [
            { name: 'Verts', artworkRef: 'verts.png' },
            { name: 'Jaunes', artworkRef: 'jaunes.png' },
          ],
        },
      ],
    });
    await call(a.cookie, 'PUT', `/admin/events/${code}/announcements`, {
      announcements: [
        { kind: 'teaser', at: at('2026-10-18T10:00:00Z'), text: 'Les Worlds arrivent !' },
        { kind: 'launch', at: at('2026-10-25T10:00:00Z'), text: 'Pronostics ouverts.' },
        { kind: 'end', at: at('2026-11-09T10:00:00Z'), text: 'Merci à tous.' },
      ],
    });
  }

  it('planificateur : réservé aux admins, même lot fermé', async () => {
    const p = await player('Alice');
    expect((await call(p.cookie, 'GET', '/admin/events')).statusCode).toBe(401);
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_EVENTS'`);
    const a = await admin('Admin');
    expect((await call(a.cookie, 'GET', '/admin/events')).statusCode).toBe(200);
  });

  it('liste de contrôle, validation d’un seul admin, programmation, ouverture puis fermeture automatiques', async () => {
    const a = await admin('Admin');
    await call(a.cookie, 'POST', '/admin/events', {
      code: 'worlds',
      name: 'Worlds 2026',
      type: 'esport',
      startsAt: at('2026-10-25T10:00:00Z'),
      endsAt: at('2026-11-08T22:00:00Z'),
    });
    // Incomplet : pas de validation possible.
    let res = await call(a.cookie, 'POST', '/admin/events/WORLDS/approve');
    expect(res.json()).toMatchObject({ error: 'event_not_ready' });
    expect(res.json().missing).toEqual(['content', 'visuals', 'announcements']);
    await db.execute(sql`delete from events`);
    await fullEsport(a);
    const tl = (await call(a.cookie, 'GET', '/admin/events')).json();
    expect(
      tl.events[0].checklist
        .filter((c: { ok: boolean }) => !c.ok)
        .map((c: { key: string }) => c.key),
    ).toEqual(['approvals']);
    // Sans validation, pas de programmation ; une seule suffit.
    res = await call(a.cookie, 'POST', '/admin/events/WORLDS/status', { to: 'scheduled' });
    expect(res.json().error).toBe('event_not_ready');
    await call(a.cookie, 'POST', '/admin/events/WORLDS/approve');
    expect((await call(a.cookie, 'GET', '/admin/events/WORLDS')).json().event.status).toBe('ready');
    // Un changement de contenu la remet en brouillon et efface les validations.
    await call(a.cookie, 'PATCH', '/admin/events/WORLDS', { endsAt: at('2026-11-09T22:00:00Z') });
    let detail = (await call(a.cookie, 'GET', '/admin/events/WORLDS')).json();
    expect([detail.event.status, detail.approvedBy]).toEqual(['draft', []]);
    await call(a.cookie, 'POST', '/admin/events/WORLDS/approve');
    await call(a.cookie, 'POST', '/admin/events/WORLDS/status', { to: 'scheduled' });

    // Job : ouverture à la date, puis verrou (dates intouchables, texte modifiable).
    const run = (t: string) => runEventLifecycle(db, new Date(t));
    expect((await run('2026-10-25T10:05:00Z')).transitions).toEqual({
      WORLDS: 'scheduled → active',
    });
    res = await call(a.cookie, 'PATCH', '/admin/events/WORLDS', {
      endsAt: at('2026-11-10T22:00:00Z'),
    });
    expect(res.json().error).toBe('event_locked');
    res = await call(a.cookie, 'PATCH', '/admin/events/WORLDS', {
      description: 'Pronostique les phases finales.',
    });
    expect(res.statusCode).toBe(200);
    expect((await run('2026-11-09T22:05:00Z')).transitions).toEqual({ WORLDS: 'active → results' });
    expect((await run('2026-11-10T22:05:00Z')).transitions.WORLDS).toContain('results → ended');
    detail = (await call(a.cookie, 'GET', '/admin/events/WORLDS')).json();
    expect(detail.event.status).toBe('ended');
  });

  it('alertes de la frise et export / import d’une année sur l’autre', async () => {
    const a = await admin('Admin');
    await fullEsport(a);
    await call(a.cookie, 'POST', '/admin/events', {
      code: 'HALLOWEEN',
      name: 'Halloween',
      type: 'thematic',
      startsAt: at('2026-10-28T00:00:00Z'),
      endsAt: at('2026-11-02T00:00:00Z'),
    });
    const tl = (await call(a.cookie, 'GET', '/admin/events')).json();
    expect(tl.alerts).toContainEqual({ kind: 'overlap', a: 'WORLDS', b: 'HALLOWEEN' });
    const exported = (await call(a.cookie, 'GET', '/admin/events/WORLDS/export')).json();
    expect(exported.matches).toHaveLength(2);
    const res = await call(a.cookie, 'POST', '/admin/events/import', {
      data: exported,
      code: 'WORLDS27',
      startsAt: at('2027-10-24T10:00:00Z'),
    });
    expect(res.statusCode).toBe(201);
    const copy = (await call(a.cookie, 'GET', '/admin/events/WORLDS27')).json();
    expect(copy.event.status).toBe('draft');
    expect(copy.matches[0].startsAt).toBe('2027-10-25T15:00:00.000Z');
    expect(copy.collections.map((c: { cards: unknown[] }) => c.cards.length)).toEqual([2, 2]);
    expect(copy.announcements.map((x: { kind: string }) => x.kind)).toEqual([
      'teaser',
      'launch',
      'end',
    ]);
    // Réglages du nouvel événement thématique : ceux de départ (pool vide à remplir).
    const h = (await call(a.cookie, 'GET', '/admin/events/HALLOWEEN')).json();
    expect(h.event.config.pool).toMatchObject({ genres: [], dailyPacks: 1 });
  });

  /** Événement esport lancé (validé, programmé, ouvert par le job) ; renvoie les ids des matchs. */
  async function liveEsport() {
    const a = await admin('Admin');
    const b = await admin('Bruno');
    await fullEsport(a);
    await call(a.cookie, 'POST', '/admin/events/WORLDS/approve');
    await call(a.cookie, 'POST', '/admin/events/WORLDS/status', { to: 'scheduled' });
    await runEventLifecycle(db, new Date('2026-10-25T10:05:00Z'));
    const d = (await call(a.cookie, 'GET', '/admin/events/WORLDS')).json();
    return { a, b, quarts: d.matches[0].id as number, finale: d.matches[1].id as number };
  }

  it('pronostics : gratuits, modifiables jusqu’au match, verrouillés ensuite, compte de 30 jours', async () => {
    const { quarts } = await liveEsport();
    now = new Date('2026-10-26T10:00:00Z');
    const p = await player('Paul');
    const young = await player('Jeune', [], 5);
    const pick = (c: { cookie: string }, x: 'a' | 'b') =>
      call(c.cookie, 'POST', '/events/WORLDS/predictions', { matchId: quarts, pick: x });
    expect((await pick(young, 'a')).json().error).toBe('event_account_too_new');
    expect((await pick(p, 'a')).statusCode).toBe(200);
    expect((await pick(p, 'b')).statusCode).toBe(200);
    let page = (await call(p.cookie, 'GET', '/events/WORLDS')).json();
    expect(page.matches[0]).toMatchObject({ pick: 'b', open: true, split: null, outsider: 'b' });
    expect(page.me.joined).toBe(true);
    now = new Date('2026-10-26T15:00:01Z');
    expect((await pick(p, 'a')).json().error).toBe('match_locked');
    page = (await call(p.cookie, 'GET', '/events/WORLDS')).json();
    expect(page.matches[0]).toMatchObject({ open: false, split: { a: 0, b: 1 } });
  });

  it('résultat confirmé par un 2e admin : pack d’équipe sans doublon, bonus outsider plafonné', async () => {
    const { a, b, quarts } = await liveEsport();
    now = new Date('2026-10-26T10:00:00Z');
    const p = await player('Paul', [], 60);
    const q = await player('Quentin', [], 60);
    await call(p.cookie, 'POST', '/events/WORLDS/predictions', { matchId: quarts, pick: 'b' });
    await call(q.cookie, 'POST', '/events/WORLDS/predictions', { matchId: quarts, pick: 'a' });
    expect(
      (
        await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/result`, {
          winner: 'b',
        })
      ).json().error,
    ).toBe('match_not_started');
    now = new Date('2026-10-26T18:00:00Z');
    await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/result`, { winner: 'b' });
    // Pas encore confirmé : rien n'est versé, le joueur ne voit pas de résultat.
    expect((await call(p.cookie, 'GET', '/events/WORLDS')).json().matches[0].winner).toBeNull();
    expect(
      (await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/confirm`)).json().error,
    ).toBe('result_same_admin');
    expect(
      (await call(b.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/confirm`)).json(),
    ).toEqual({
      rewarded: 1,
    });
    const page = (await call(p.cookie, 'GET', '/events/WORLDS')).json();
    expect(page.me).toMatchObject({ correct: 1, played: 1, outsiderCoins: 20 });
    // Pack de 3 cartes parmi 4 équipes : 3 différentes (priorité aux manquantes).
    const owned = page.collections
      .flatMap((c: { cards: { owned: number }[] }) => c.cards)
      .filter((c: { owned: number }) => c.owned);
    expect(owned).toHaveLength(3);
    expect((await call(q.cookie, 'GET', '/events/WORLDS')).json().me.correct).toBe(0);
    const { rows } = await db.execute<{ coins: number }>(
      sql`select coins from users where id = ${p.id}`,
    );
    expect(rows[0]!.coins).toBe(20);
    const notes = (await call(p.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items[0]).toMatchObject({ kind: 'event_result', payload: { coins: 20 } });
    expect(notes.items[0].payload.cards).toHaveLength(3);

    // Correction : Quentin avait vu juste avec le bon résultat, il reçoit ce qui lui manque ;
    // Paul garde son pack.
    await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/correct`, { winner: 'a' });
    expect((await call(q.cookie, 'GET', '/events/WORLDS')).json().me.correct).toBe(1);
    const dash = (await call(a.cookie, 'GET', '/admin/events/WORLDS/dashboard')).json();
    expect(dash).toMatchObject({ participants: 2, cardsGiven: 6 });
    expect(dash.matches[0]).toMatchObject({
      picks: { a: 1, b: 1 },
      rewarded: 2,
      enteredBy: 'Admin',
      confirmedBy: 'Bruno',
    });
  });

  it('comptes liés : un seul pronostic par match, recopié ; bonus outsider au principal', async () => {
    const { a, b, quarts } = await liveEsport();
    now = new Date('2026-10-26T10:00:00Z');
    const main = await player('Paul', [], 60);
    const alt = await player('Paulo', [], 60);
    await db.execute(
      sql`insert into discord_accounts (discord_id, username) values ('777', 'paul')`,
    );
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('777', ${main.id}, true), ('777', ${alt.id}, false)
    `);
    const pick = (c: { cookie: string }, x: 'a' | 'b') =>
      call(c.cookie, 'POST', '/events/WORLDS/predictions', { matchId: quarts, pick: x });
    // Le 2e compte pronostique en premier : son choix est recopié sur le principal.
    expect((await pick(alt, 'b')).statusCode).toBe(200);
    expect((await call(main.cookie, 'GET', '/events/WORLDS')).json().matches[0].pick).toBe('b');
    // Le principal n'a pas encore pronostiqué lui-même, mais le groupe a une réponse : un autre
    // choix venant d'un compte qui n'a pas de pronostic serait refusé ; ici il en a un (recopié).
    expect((await pick(main, 'a')).statusCode).toBe(200);
    expect((await call(alt.cookie, 'GET', '/events/WORLDS')).json().matches[0].pick).toBe('a');
    // Un 3e compte rejoint le groupe : un choix différent est refusé, avec celui du groupe.
    const third = await player('Paulette', [], 60);
    await db.execute(
      sql`insert into discord_links (discord_id, user_id) values ('777', ${third.id})`,
    );
    await db.execute(sql`delete from event_predictions where user_id = ${third.id}`);
    const refused = await pick(third, 'b');
    expect(refused.json()).toMatchObject({ error: 'linked_prediction' });
    // Résultat « a » (l'outsider est « b » : pas de bonus) ; packs pour chaque compte.
    now = new Date('2026-10-26T18:00:00Z');
    await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/result`, { winner: 'a' });
    await call(b.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/confirm`);
    expect((await call(main.cookie, 'GET', '/events/WORLDS')).json().me.correct).toBe(1);
    expect((await call(alt.cookie, 'GET', '/events/WORLDS')).json().me.correct).toBe(1);
  });

  it('comptes liés : bonus outsider seulement au compte principal', async () => {
    const { a, b, quarts } = await liveEsport();
    now = new Date('2026-10-26T10:00:00Z');
    const main = await player('Paul', [], 60);
    const alt = await player('Paulo', [], 60);
    await db.execute(
      sql`insert into discord_accounts (discord_id, username) values ('777', 'paul')`,
    );
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('777', ${main.id}, true), ('777', ${alt.id}, false)
    `);
    await call(alt.cookie, 'POST', '/events/WORLDS/predictions', { matchId: quarts, pick: 'b' });
    now = new Date('2026-10-26T18:00:00Z');
    await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/result`, { winner: 'b' });
    await call(b.cookie, 'POST', `/admin/events/WORLDS/matches/${quarts}/confirm`);
    const { rows } = await db.execute<{ id: number; coins: number }>(
      sql`select id, coins from users where id in (${main.id}, ${alt.id}) order by id`,
    );
    expect(rows.map((r) => r.coins)).toEqual([20, 0]);
  });

  it('match annulé : pronostics annulés et joueurs prévenus ; fin : cosmétiques par collections', async () => {
    const { a, b, quarts, finale } = await liveEsport();
    now = new Date('2026-10-26T10:00:00Z');
    const p = await player('Paul', [], 60);
    await call(p.cookie, 'POST', '/events/WORLDS/predictions', { matchId: finale, pick: 'a' });
    await call(a.cookie, 'POST', `/admin/events/WORLDS/matches/${finale}/cancel`);
    let page = (await call(p.cookie, 'GET', '/events/WORLDS')).json();
    expect(page.matches[1]).toMatchObject({ status: 'cancelled', pick: null });
    expect(
      (await call(p.cookie, 'GET', '/me/notifications')).json().items[0].payload.cancelled,
    ).toBe(true);

    // Paul reçoit toutes les cartes du groupe A : 1 collection complète à la fin.
    await db.execute(sql`
      insert into user_event_cards (user_id, event_card_id)
      select ${p.id}, c.id from event_cards c join event_collections k on k.id = c.collection_id where k.name = 'Groupe A'
    `);
    await call(p.cookie, 'POST', '/events/WORLDS/predictions', { matchId: quarts, pick: 'a' });
    page = (await call(p.cookie, 'GET', '/events/WORLDS')).json();
    expect(page.collections.map((c: { complete: boolean }) => c.complete)).toEqual([true, false]);
    await runEventLifecycle(db, new Date('2026-11-09T22:05:00Z'));
    await runEventLifecycle(db, new Date('2026-11-10T22:05:00Z'));
    const { rows } = await db.execute<{ cosmetic_ref: string }>(
      sql`select cosmetic_ref from user_cosmetics where user_id = ${p.id} order by cosmetic_ref`,
    );
    expect(rows.map((r) => r.cosmetic_ref)).toEqual([
      'event:WORLDS:1:badge',
      'event:WORLDS:participation:badge',
    ]);
    void b;
  });

  /** Événement thématique lancé (pool : genre « fighting ») et son set dans la série. */
  async function liveThematic(kind: 'thematic' | 'community' = 'thematic') {
    const a = await admin('Admin');
    const code = kind === 'thematic' ? 'HALLO' : 'MILLION';
    await call(a.cookie, 'POST', '/admin/events', {
      code,
      name: kind === 'thematic' ? 'Halloween' : 'Le million',
      type: kind,
      startsAt: at('2026-10-20T00:00:00Z'),
      endsAt: at('2026-11-01T00:00:00Z'),
    });
    const d = (await call(a.cookie, 'GET', `/admin/events/${code}`)).json();
    if (kind === 'thematic') {
      await call(a.cookie, 'PATCH', `/admin/events/${code}`, {
        config: {
          ...d.event.config,
          pool: { genres: ['fighting'], themes: [], franchises: [], platforms: [], dailyPacks: 1 },
        },
      });
    } else {
      await call(a.cookie, 'PATCH', `/admin/events/${code}`, {
        config: {
          ...d.event.config,
          goal: { metric: 'packs_opened', target: 3, label: '3 packs' },
          rewards: {
            participation: 'badge',
            tiers: [{ count: 1, cosmetic: 'frame', title: null }],
          },
        },
      });
    }
    await db.execute(sql`update events set status = 'active' where code = ${code}`);
    return { a, code };
  }

  it('thématique : pack gratuit du thème, 1 par jour, dernière carte en Édition Arène liée', async () => {
    await db.execute(sql`delete from sets`);
    const [set] = (
      await db.execute<{ id: number }>(sql`
        insert into sets (series_id, type, key, name, total) values ((select max(id) from series), 'genre', 'fighting', 'Combat', 6) returning id
      `)
    ).rows;
    await db.execute(
      sql`insert into set_cards (set_id, card_id) select ${set!.id}, id from cards where id in (1, 2, 3, 101, 102, 201)`,
    );
    await db.execute(sql`
      insert into pack_types (code, name, odds, binds_cards, is_active)
      values ('event', 'Pack d''événement', ${JSON.stringify(Array.from({ length: 5 }, () => ({ starter: 100 })))}::jsonb, false, false)
      on conflict (code) do nothing
    `);
    await liveThematic();
    const p = await player('Paul', [], 60);
    const packOfDay = async () => (await call(p.cookie, 'GET', '/events')).json().current[0].pack;
    expect(await packOfDay()).toEqual({ left: 1, total: 1, collected: false, nextAt: null });
    const res = await call(p.cookie, 'POST', '/events/HALLO/pack', {
      idempotencyKey: randomUUID(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ total: 5, revealedCount: 0 });
    expect(res.json().cards).toBeUndefined();
    expect(
      (await call(p.cookie, 'POST', '/events/HALLO/pack', { idempotencyKey: randomUUID() })).json()
        .error,
    ).toBe('event_pack_daily');
    // Récupéré : l'accueil retire son bloc, prochain pack à minuit (Paris).
    const collected = await packOfDay();
    expect(collected).toMatchObject({ left: 0, total: 1, collected: true });
    // Accueil : le pack reste listé à 0, avec l'heure du prochain ; le serveur refuse de l'ouvrir.
    const slots = (await call(p.cookie, 'GET', '/me/pack-stock')).json().packs;
    expect(slots).toContainEqual(
      expect.objectContaining({ key: 'event:HALLO', count: 0, nextAt: collected.nextAt }),
    );
    expect(new Date(collected.nextAt).getTime()).toBeGreaterThan(now.getTime());
    await call(p.cookie, 'POST', `/packs/openings/${res.json().openingId}/reveal-all`);
    const { rows } = await db.execute<{
      card_id: number;
      finish: string;
      is_bound: boolean;
      event: string | null;
    }>(sql`
      select uc.card_id, uc.finish, uc.is_bound, e.code as event from user_cards uc
      left join events e on e.id = uc.event_id where uc.user_id = ${p.id}
    `);
    expect(rows.every((r) => [1, 2, 3, 101, 102, 201].includes(r.card_id))).toBe(true);
    const arena = rows.filter((r) => r.finish === 'arena');
    expect(arena).toHaveLength(1);
    expect(arena[0]).toMatchObject({ is_bound: true, event: 'HALLO' });
    expect(
      rows.filter((r) => r.finish !== 'arena').every((r) => !r.is_bound && r.event === null),
    ).toBe(true);
    // Lendemain : un nouveau pack.
    now = new Date(collected.nextAt);
    expect(await packOfDay()).toMatchObject({ left: 1, collected: false });
    expect(
      (await call(p.cookie, 'POST', '/events/HALLO/pack', { idempotencyKey: randomUUID() }))
        .statusCode,
    ).toBe(200);
  });

  it('audit A3 : le pack thématique tire avec les taux de sa ligne pack_types', async () => {
    await db.execute(sql`delete from sets`);
    const [set] = (
      await db.execute<{ id: number }>(sql`
        insert into sets (series_id, type, key, name, total) values ((select max(id) from series), 'genre', 'fighting', 'Combat', 6) returning id
      `)
    ).rows;
    await db.execute(
      sql`insert into set_cards (set_id, card_id) select ${set!.id}, id from cards where id in (1, 2, 3, 101, 102, 103, 104, 105, 201)`,
    );
    // Taux du pack : 100 % Bonus. Avant, le serveur prenait les taux du pack classique en dur.
    const bonusOnly = JSON.stringify(Array.from({ length: 5 }, () => ({ bonus: 100 })));
    await db.execute(sql`
      insert into pack_types (code, name, odds, binds_cards, is_active)
      values ('event', 'Pack d''événement', ${bonusOnly}::jsonb, false, false)
      on conflict (code) do update set odds = excluded.odds
    `);
    await liveThematic();
    const p = await player('Paula', [], 60);
    const res = await call(p.cookie, 'POST', '/events/HALLO/pack', {
      idempotencyKey: randomUUID(),
    });
    expect(res.statusCode).toBe(200);
    const { rows } = await db.execute<{ cards: { rarity: string }[] }>(
      sql`select cards from pack_openings where id = ${res.json().openingId}`,
    );
    expect(rows[0]!.cards.map((c) => c.rarity)).toEqual([
      'bonus',
      'bonus',
      'bonus',
      'bonus',
      'bonus',
    ]);
    const starterOnly = JSON.stringify(Array.from({ length: 5 }, () => ({ starter: 100 })));
    await db.execute(sql`update pack_types set odds = ${starterOnly}::jsonb where code = 'event'`);
  });

  it('communautaire : jauge collective, palier atteint pour tous les participants', async () => {
    const { code } = await liveThematic('community');
    const p = await player('Paul');
    const q = await player('Quentin');
    const { trackCommunity } = await import('./services/events');
    await db.transaction((tx) =>
      trackCommunity(tx, p.id, [{ type: 'pack_opened', count: 2 }], now),
    );
    await db.transaction((tx) =>
      trackCommunity(tx, q.id, [{ type: 'pack_opened', count: 1 }, { type: 'card_revealed' }], now),
    );
    const page = (await call(p.cookie, 'GET', `/events/${code}`)).json();
    expect(page.goal).toMatchObject({ target: 3, total: 3, mine: 2 });
    await runEventLifecycle(db, new Date('2026-11-01T00:05:00Z'));
    await db.execute(
      sql`update events set status = 'results', rewards_at = ${new Date('2026-11-01T00:00:00Z')} where code = ${code}`,
    );
    await runEventLifecycle(db, new Date('2026-11-01T00:10:00Z'));
    const { rows } = await db.execute<{ user_id: number; cosmetic_ref: string }>(
      sql`select user_id, cosmetic_ref from user_cosmetics order by user_id, cosmetic_ref`,
    );
    expect(rows.filter((r) => r.user_id === q.id).map((r) => r.cosmetic_ref)).toEqual([
      'event:MILLION:1:frame',
      'event:MILLION:participation:badge',
    ]);
  });
  it('gros événement (retours D5) : un thématique avec une jauge commune', async () => {
    const { a, code } = await liveThematic('thematic');
    // Réglé avant le lancement (un événement en cours est verrouillé).
    await db.execute(sql`update events set status = 'draft' where code = ${code}`);
    const d = (await call(a.cookie, 'GET', `/admin/events/${code}`)).json();
    const patched = await call(a.cookie, 'PATCH', `/admin/events/${code}`, {
      config: { ...d.event.config, goal: { metric: 'packs_opened', target: 5, label: '5 packs' } },
    });
    expect(patched.statusCode).toBe(200);
    await db.execute(sql`update events set status = 'active' where code = ${code}`);
    const p = await player('Gaspard');
    const { trackCommunity } = await import('./services/events');
    await db.transaction((tx) =>
      trackCommunity(tx, p.id, [{ type: 'pack_opened', count: 4 }], now),
    );
    const page = (await call(p.cookie, 'GET', `/events/${code}`)).json();
    expect(page.goal).toMatchObject({ target: 5, total: 4, mine: 4 });
    expect(page.rules.pool.dailyPacks).toBe(1);
  });
});

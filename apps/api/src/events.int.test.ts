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

const url = process.env.TEST_DATABASE_URL;

/**
 * Événements (lot 7, `FEATURE_EVENTS`, §18.10) : planificateur (création, liste de contrôle,
 * validation par 2 admins, programmation, verrou, export / import), cycle de vie, pronostics.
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
      sql`truncate users, feature_flags, economy_config, events, moderation_log restart identity cascade`,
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
    return p;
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
    expect((await call(p.cookie, 'GET', '/admin/events')).statusCode).toBe(403);
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_EVENTS'`);
    const a = await admin('Admin');
    expect((await call(a.cookie, 'GET', '/admin/events')).statusCode).toBe(200);
  });

  it('liste de contrôle, 2 validations, programmation, ouverture puis fermeture automatiques', async () => {
    const a = await admin('Admin');
    const b = await admin('Bruno');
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
    await call(a.cookie, 'POST', '/admin/events/WORLDS/approve');
    expect((await call(a.cookie, 'GET', '/admin/events/WORLDS')).json().event.status).toBe('draft');
    await call(b.cookie, 'POST', '/admin/events/WORLDS/approve');
    expect((await call(a.cookie, 'GET', '/admin/events/WORLDS')).json().event.status).toBe('ready');
    // Un changement de contenu la remet en brouillon et efface les validations.
    await call(a.cookie, 'PATCH', '/admin/events/WORLDS', { endsAt: at('2026-11-09T22:00:00Z') });
    let detail = (await call(a.cookie, 'GET', '/admin/events/WORLDS')).json();
    expect([detail.event.status, detail.approvedBy]).toEqual(['draft', []]);
    await call(a.cookie, 'POST', '/admin/events/WORLDS/approve');
    await call(b.cookie, 'POST', '/admin/events/WORLDS/approve');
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
});

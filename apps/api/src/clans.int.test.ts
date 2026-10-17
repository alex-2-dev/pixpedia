import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  drawPool,
  drawPoolCounts,
  games,
  packTypes,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  DEFAULT_RARITY_PARAMS,
  ECONOMY_DEFAULTS,
  FAMILY_KEYS,
  RARITY_KEYS,
  perCardSlots,
} from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { economyRules } from './services/economy';
import { trackClan, grantClanMonth } from './services/clans';

const url = process.env.TEST_DATABASE_URL;

/**
 * Clans (lot 5, `FEATURE_COMMUNITY`, §25.6) : création, recrutement (libre, sur demande, sur
 * invitation), rôles, délai de 48 h, objectifs de la semaine, coffre, pack de clan, chef
 * inactif, classement mensuel. Lundi 19/10/2026 = début de semaine.
 */
describe.skipIf(!url)('Clans (intégration, FEATURE_COMMUNITY)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');
  let clanTypeId = 0;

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
    const [standard] = await db
      .insert(packTypes)
      .values({ code: 'standard', name: 'Pack standard', odds: perCardSlots({ starter: 100 }) })
      .returning();
    const [clan] = await db
      .insert(packTypes)
      .values({
        code: 'clan',
        name: 'Pack de clan',
        odds: perCardSlots({ starter: 100 }),
        bindsCards: true,
        isActive: false,
      })
      .returning();
    clanTypeId = clan!.id;
    for (const [ri, rarity] of RARITY_KEYS.entries()) {
      for (let n = 1; n <= 5; n++) {
        const id = ri * 100 + n;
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
        await db.insert(drawPool).values({ packTypeId: standard!.id, rarity, idx: n, cardId: id });
      }
      await db.insert(drawPoolCounts).values({ packTypeId: standard!.id, rarity, n: 5 });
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
    await db.execute(
      sql`truncate users, feature_flags, clans, economy_config restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true)`,
    );
    now = new Date('2026-10-20T08:00:00Z');
  });

  /** Joueur inscrit il y a `ageDays` jours (création de clan : compte de plus de 7 jours). */
  async function player(name: string, ageDays = 30) {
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
  const identity = { emblem: 'dragon', emblemColor: '#FF8A3D', motto: 'retro', recruit: 'open' };
  const setClansConfig = (patch: Partial<typeof ECONOMY_DEFAULTS.clans>) =>
    db.execute(sql`
      insert into economy_config (season_id, key, value)
      values (null, 'clans', ${JSON.stringify({ ...ECONOMY_DEFAULTS.clans, ...patch })}::jsonb)
    `);
  /** Simule des actions dans le jeu pour le joueur (même chemin que les missions). */
  const act = async (userId: number, events: Parameters<typeof trackClan>[3]) => {
    const rules = await economyRules(settings, db, now);
    await db.transaction((tx) => trackClan(tx, rules.clans, userId, events, now));
  };

  it('création : compte de plus de 7 jours, nom et tag uniques, un seul clan', async () => {
    const young = await player('Jeune', 3);
    expect(
      (
        await call(young.cookie, 'POST', '/clans', { ...identity, name: 'Les Rétro', tag: 'rtg' })
      ).json().error,
    ).toBe('clan_account_too_new');
    const a = await player('Alice');
    const res = await call(a.cookie, 'POST', '/clans', {
      ...identity,
      name: 'Les Rétro',
      tag: 'rtg',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ tag: 'RTG' });
    // Texte libre refusé : devise hors liste.
    expect(
      (
        await call(a.cookie, 'POST', '/clans', {
          ...identity,
          motto: 'ouvert à tous',
          name: 'X',
          tag: 'XYZ',
        })
      ).statusCode,
    ).toBe(400);
    const b = await player('Bruno');
    expect(
      (
        await call(b.cookie, 'POST', '/clans', { ...identity, name: 'les rétro', tag: 'ABC' })
      ).json().error,
    ).toBe('clan_taken');
    expect(
      (await call(a.cookie, 'POST', '/clans', { ...identity, name: 'Autre', tag: 'AUT' })).json()
        .error,
    ).toBe('already_in_clan');
    const mine = (await call(a.cookie, 'GET', '/clan')).json();
    expect(mine.role).toBe('leader');
    expect(mine.clan).toMatchObject({ name: 'Les Rétro', tag: 'RTG', members: 1 });
    expect(mine.objectives).toHaveLength(3);
    // Profil public : le clan apparaît.
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_DUEL', false) on conflict do nothing`,
    );
    expect((await call(b.cookie, 'GET', '/profiles/Alice')).json().clan).toMatchObject({
      tag: 'RTG',
    });
  });

  it('recrutement : libre, sur demande, sur invitation ; taille maximale', async () => {
    await setClansConfig({ maxMembers: 3 });
    const a = await player('Alice');
    await call(a.cookie, 'POST', '/clans', {
      ...identity,
      recruit: 'request',
      name: 'Clan A',
      tag: 'AAA',
    });
    const b = await player('Bruno');
    expect((await call(b.cookie, 'POST', '/clans/aaa/join')).json()).toEqual({
      status: 'requested',
    });
    const notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items[0]).toMatchObject({ kind: 'clan_request', payload: { from: 'Bruno' } });
    expect((await call(a.cookie, 'GET', '/clan')).json().requests).toEqual(['Bruno']);
    await call(a.cookie, 'POST', '/clan/requests/Bruno', { accept: true });
    expect((await call(b.cookie, 'GET', '/clan')).json().role).toBe('member');
    // Un membre ne gère pas les demandes.
    expect((await call(b.cookie, 'POST', '/clan/invite/Alice')).statusCode).toBe(403);

    await call(a.cookie, 'PATCH', '/clan', { ...identity, recruit: 'invite' });
    const c = await player('Chloe');
    expect((await call(c.cookie, 'POST', '/clans/AAA/join')).json().error).toBe('clan_invite_only');
    await call(a.cookie, 'POST', '/clan/invite/Chloe');
    const invites = (await call(c.cookie, 'GET', '/clan')).json();
    expect(invites.invites).toMatchObject([{ tag: 'AAA', by: 'Alice' }]);
    expect((await call(c.cookie, 'POST', '/clans/AAA/join')).json()).toEqual({ status: 'joined' });
    // Clan plein (3 membres).
    const d = await player('Dora');
    expect((await call(a.cookie, 'POST', '/clan/invite/Dora')).json().error).toBe('clan_full');
    await call(a.cookie, 'PATCH', '/clan', identity);
    expect((await call(d.cookie, 'POST', '/clans/AAA/join')).json().error).toBe('clan_full');
    // Fil du clan : les arrivées.
    const feed = (await call(a.cookie, 'GET', '/feed?scope=clan')).json();
    expect(feed.items.filter((i: { kind: string }) => i.kind === 'clan_join')).toHaveLength(3);
  });

  it('rôles : 3 officiers au plus, exclusions, passage de chef, délai de 48 h', async () => {
    await setClansConfig({ officersMax: 1 });
    const a = await player('Alice');
    await call(a.cookie, 'POST', '/clans', { ...identity, name: 'Clan A', tag: 'AAA' });
    const b = await player('Bruno');
    const c = await player('Chloe');
    const d = await player('Dora');
    for (const p of [b, c, d]) await call(p.cookie, 'POST', '/clans/AAA/join');
    await call(a.cookie, 'PUT', '/clan/members/Bruno/role', { role: 'officer' });
    expect(
      (await call(a.cookie, 'PUT', '/clan/members/Chloe/role', { role: 'officer' })).json().error,
    ).toBe('clan_officers_full');
    expect(
      (await call(b.cookie, 'PUT', '/clan/members/Chloe/role', { role: 'officer' })).statusCode,
    ).toBe(403);
    // Un officier exclut un membre, pas le chef.
    expect((await call(b.cookie, 'DELETE', '/clan/members/Alice')).statusCode).toBe(403);
    expect((await call(b.cookie, 'DELETE', '/clan/members/Dora')).statusCode).toBe(200);
    // Exclue : même délai de 48 h qu'un départ.
    const other = await player('Eve');
    await call(other.cookie, 'POST', '/clans', { ...identity, name: 'Clan B', tag: 'BBB' });
    expect((await call(d.cookie, 'POST', '/clans/BBB/join')).json().error).toBe('clan_cooldown');
    now = new Date(now.getTime() + 49 * 3_600_000);
    expect((await call(d.cookie, 'POST', '/clans/BBB/join')).json()).toEqual({ status: 'joined' });
    // Le chef part : l'officier prend la main.
    await call(a.cookie, 'POST', '/clan/leave');
    expect((await call(b.cookie, 'GET', '/clan')).json().role).toBe('leader');
    expect((await call(a.cookie, 'GET', '/clan')).json().cooldownUntil).not.toBeNull();
  });

  it('chef inactif 30 jours : le rôle passe à l’officier le plus actif', async () => {
    const a = await player('Alice');
    await call(a.cookie, 'POST', '/clans', { ...identity, name: 'Clan A', tag: 'AAA' });
    const b = await player('Bruno');
    const c = await player('Chloe');
    await call(b.cookie, 'POST', '/clans/AAA/join');
    await call(c.cookie, 'POST', '/clans/AAA/join');
    await call(a.cookie, 'PUT', '/clan/members/Chloe/role', { role: 'officer' });
    await db.execute(
      sql`update users set last_active_at = ${new Date(now.getTime() - 31 * 86_400_000)} where id = ${a.id}`,
    );
    // La requête d'Alice la marquerait active : c'est Bruno qui ouvre l'écran du clan.
    const view = (await call(b.cookie, 'GET', '/clan')).json();
    expect(view.members.find((m: { username: string }) => m.username === 'Chloe').role).toBe(
      'leader',
    );
    expect(view.members.find((m: { username: string }) => m.username === 'Alice').role).toBe(
      'member',
    );
  });

  it('objectifs, coffre de la semaine passée, pack de clan lié', async () => {
    await setClansConfig({
      objectivesPerWeek: 2,
      objectives: [
        { type: 'packs_opened', perMember: 2, weight: 1 },
        { type: 'duel_wins', perMember: 1, weight: 1 },
      ],
      chest: [{ objectives: 1, shards: 40, clanPacks: 1, cosmeticPercent: 100 }],
    });
    const a = await player('Alice');
    await call(a.cookie, 'POST', '/clans', { ...identity, name: 'Clan A', tag: 'AAA' });
    const b = await player('Bruno');
    await call(b.cookie, 'POST', '/clans/AAA/join');
    // Mardi : Bruno arrive, Chloé arrivera samedi (moins de 3 jours avant la fin de semaine).
    let view = (await call(a.cookie, 'GET', '/clan')).json();
    const packs = view.objectives.find((o: { type: string }) => o.type === 'packs_opened');
    expect(packs.target).toBe(10); // 2 par membre, calculé sur 5 membres au moins.
    await act(a.id, [{ type: 'pack_opened', count: 6 }]);
    await act(b.id, [{ type: 'pack_opened', count: 6 }]);
    now = new Date('2026-10-24T10:00:00Z');
    const c = await player('Chloe');
    await call(c.cookie, 'POST', '/clans/AAA/join');
    await act(c.id, [{ type: 'pack_opened', count: 1 }]);
    view = (await call(a.cookie, 'GET', '/clan')).json();
    expect(view.objectives.find((o: { type: string }) => o.type === 'packs_opened')).toMatchObject({
      progress: 10,
      done: true,
    });
    expect(view.members.find((m: { username: string }) => m.username === 'Bruno').points).toBe(6);
    // Pendant la semaine : rien à ouvrir (le coffre est celui de la semaine passée).
    expect((await call(a.cookie, 'POST', '/clan/chest')).json().error).toBe('chest_no_objective');

    // Semaine suivante : Alice et Bruno ouvrent ; Chloé est trop récente.
    now = new Date('2026-10-27T10:00:00Z');
    const d = await player('Dora');
    await call(d.cookie, 'POST', '/clans/AAA/join');
    const chest = (await call(a.cookie, 'GET', '/clan')).json().chest;
    expect(chest).toMatchObject({ week: '2026-10-19', objectivesDone: 1, canOpen: true });
    const opened = (await call(a.cookie, 'POST', '/clan/chest')).json();
    expect(opened).toEqual({ shards: 40, clanPacks: 1, cosmetic: 'clan:AAA:2026-10-19:badge' });
    expect((await call(a.cookie, 'POST', '/clan/chest')).json().error).toBe('chest_opened');
    expect((await call(c.cookie, 'POST', '/clan/chest')).json().error).toBe('chest_too_new');
    expect((await call(d.cookie, 'POST', '/clan/chest')).json().error).toBe('chest_too_new');
    const { rows } = await db.execute<{ shards: number; clan_packs: number }>(
      sql`select shards, clan_packs from users where id = ${a.id}`,
    );
    expect(rows[0]).toMatchObject({ shards: 40, clan_packs: 1 });
    // Un badge de clan apparaît dans les badges du profil.
    const profile = (await call(b.cookie, 'GET', '/profiles/Alice')).json();
    expect(profile.badges.map((x: { label: string }) => x.label)).toContain(
      'Badge du coffre AAA (semaine du 19/10)',
    );
    // Bruno ouvre aussi : une seule entrée « coffre ouvert » par clan et par semaine dans le fil.
    await call(b.cookie, 'POST', '/clan/chest');
    const feed = (await call(b.cookie, 'GET', '/feed?scope=clan')).json();
    expect(feed.items.filter((i: { kind: string }) => i.kind === 'clan_chest')).toHaveLength(1);

    // Pack de clan : cartes liées, Bonus ou mieux garanti.
    const res = await call(a.cookie, 'POST', '/packs/open', {
      packTypeId: clanTypeId,
      idempotencyKey: randomUUID(),
    });
    expect(res.statusCode).toBe(200);
    await call(a.cookie, 'POST', `/packs/openings/${res.json().openingId}/reveal-all`);
    const { rows: copies } = await db.execute<{ is_bound: boolean }>(
      sql`select is_bound from user_cards where user_id = ${a.id}`,
    );
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.every((x) => x.is_bound)).toBe(true);
    expect(
      (
        await call(a.cookie, 'POST', '/packs/open', {
          packTypeId: clanTypeId,
          idempotencyKey: randomUUID(),
        })
      ).json().error,
    ).toBe('no_clan_packs');
  });

  it('classement mensuel et cosmétiques du mois (clans de 10 membres et plus)', async () => {
    await setClansConfig({ rankedMinMembers: 2 });
    const a = await player('Alice');
    await call(a.cookie, 'POST', '/clans', { ...identity, name: 'Clan A', tag: 'AAA' });
    const b = await player('Bruno');
    await call(b.cookie, 'POST', '/clans/AAA/join');
    const c = await player('Chloe');
    await call(c.cookie, 'POST', '/clans', { ...identity, name: 'Clan Solo', tag: 'SOL' });
    await db.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound) values (${a.id}, 1, 'normal', false),
        (${b.id}, 2, 'normal', false), (${b.id}, 1, 'normal', false), (${c.id}, 3, 'normal', false)
    `);
    await db.execute(sql`update clan_objectives set completed_at = ${now} where clan_id = 1`);
    await call(a.cookie, 'GET', '/clan'); // crée les objectifs de la semaine
    await db.execute(
      sql`update clan_objectives set completed_at = ${now}, progress = target where clan_id = 1`,
    );
    const ranking = (await call(a.cookie, 'GET', '/clans/ranking')).json();
    expect(ranking.month).toBe('2026-10');
    expect(ranking.clans[0]).toMatchObject({
      tag: 'AAA',
      rank: 1,
      objectives: 3,
      codex: 2,
      score: 300,
    });
    expect(ranking.clans[1]).toMatchObject({ tag: 'SOL', rank: null, ranked: false });
    // Le 1er novembre : cosmétiques du mois d'octobre, une seule fois.
    const nov = new Date('2026-11-01T06:00:00Z');
    const res = await grantClanMonth(db, settings, nov);
    expect(res).toEqual({ month: '2026-10', granted: [{ tag: 'AAA', rank: 1, members: 2 }] });
    await grantClanMonth(db, settings, nov);
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from user_cosmetics where user_id = ${a.id}`,
    );
    expect(rows[0]!.n).toBe(4); // badge, cadre, fond, titre
    const titles = (await call(a.cookie, 'GET', '/me/profile')).json().options.titles;
    expect(titles.map((t: { label: string }) => t.label)).toContain('Clan champion d’octobre 2026');
  });
});

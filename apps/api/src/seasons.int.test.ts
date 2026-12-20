import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import {
  cards,
  createDb,
  createSettings,
  drawPool,
  drawPoolCounts,
  games,
  packTypes,
  seasonCards,
  seasons,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  DEFAULT_RARITY_PARAMS,
  RARITY_KEYS,
  contrastRatio,
  perCardSlots,
  type Rarity,
} from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';

const url = process.env.TEST_DATABASE_URL;

/**
 * Moteur de saison (lot 3a, `FEATURE_SEASONS`) : stock quotidien de packs de saison, cartes
 * liées de l'Édition Saison, doublons en jetons, set complet daté, XP et paliers du passe.
 * Set de saison : 6 cartes par rareté (carte `rarityIndex * 10 + n`), saison S0 lancée le
 * lundi 12 octobre 2026 à minuit (Paris), 4 semaines de jeu.
 */
describe.skipIf(!url)('Saisons (intégration, FEATURE_SEASONS)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let seasonId = 0;
  let seasonPackId = 0;
  // Lundi 12 octobre 2026, 10 h à Paris : packs de 0 h et 6 h arrivés.
  let now = new Date('2026-10-12T08:00:00Z');
  let counter = 0;
  const rng = (max: number) => (max === 10_000 ? 0 : counter++ % max);
  const cardOf = (rarity: Rarity, n = 1) => RARITY_KEYS.indexOf(rarity) * 10 + n;
  const SET_SIZE = RARITY_KEYS.length * 6;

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
    const [type] = await db
      .insert(packTypes)
      .values({ code: 'standard', name: 'Pack standard', odds: perCardSlots({ starter: 100 }) })
      .returning();
    const [seasonType] = await db
      .insert(packTypes)
      .values({
        code: 'season',
        name: 'Pack de saison',
        filter: { season: true },
        odds: perCardSlots({ starter: 100 }),
        finishOdds: { holo: 0, fullart: 0 },
        bindsCards: true,
        isActive: false,
      })
      .returning();
    seasonPackId = seasonType!.id;
    const [season] = await db
      .insert(seasons)
      .values({
        code: 'S0',
        number: 0,
        name: 'PRESS START',
        themeSlug: 'press-start',
        themeRules: {},
        startsAt: new Date('2026-10-11T22:00:00Z'),
        playEndsAt: new Date('2026-11-08T23:00:00Z'),
        endsAt: new Date('2026-11-15T23:00:00Z'),
        status: 'active',
      })
      .returning();
    seasonId = season!.id;
    let idx = 0;
    for (const rarity of RARITY_KEYS) {
      for (let n = 1; n <= 6; n++) {
        const id = cardOf(rarity, n);
        await db.insert(games).values({ id, name: `${rarity} ${n}`, slug: `jeu-${id}` });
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
          family: 'action',
        });
        await db.insert(drawPool).values({ packTypeId: type!.id, rarity, idx: n, cardId: id });
        await db
          .insert(seasonCards)
          .values({ seasonId, cardId: id, number: ++idx, rarity, drawIdx: idx });
      }
      await db.insert(drawPoolCounts).values({ packTypeId: type!.id, rarity, n: 6 });
    }
    settings = createSettings(db, 0);
    app = await buildApp({
      db,
      rateLimit: false,
      cookieSecure: false,
      settings,
      randomInt: rng,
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
    await db.execute(sql`truncate users, feature_flags restart identity cascade`);
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_ECONOMY', true), ('FEATURE_SEASONS', true), ('FEATURE_FORGE_ANY', true), ('FEATURE_FAVORITE_BOOST', true), ('FEATURE_PIXEL_SEASON_PACKS', true), ('FEATURE_SHOP_MULTI', true), ('FEATURE_PACK_NOTICES', true), ('FEATURE_GOLD_STOCK', true)`,
    );
    now = new Date('2026-10-12T08:00:00Z');
    counter = 0;
  });

  async function register(name = 'Joueur'): Promise<{ cookie: string; id: number }> {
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
    const cookie = res.cookies.find((c) => c.name === 'pixpedia_session')!;
    return { cookie: `${cookie.name}=${cookie.value}`, id: res.json().user.id };
  }

  const openSeason = (cookie: string) =>
    app.inject({
      method: 'POST',
      url: '/packs/open',
      headers: { cookie },
      payload: { packTypeId: seasonPackId, idempotencyKey: randomUUID() },
    });

  const revealAll = async (cookie: string, openingId: number) =>
    (
      await app.inject({
        method: 'POST',
        url: `/packs/openings/${openingId}/reveal-all`,
        headers: { cookie },
      })
    ).json<{
      cards: { cardId: number; rarity: Rarity; season?: { theme?: string } | null }[];
    }>().cards;

  const progress = async (userId: number) => {
    const { rows } = await db.execute<{
      xp: number;
      tier: number;
      tokens: number;
      pixels: number;
      bonus_packs: number;
      packs_opened: number;
      packs_since_hof: number;
      completed_at: Date | null;
    }>(sql`select * from user_seasons where user_id = ${userId} and season_id = ${seasonId}`);
    return rows[0];
  };

  const ownSeasonCards = async (userId: number, except: number[] = []) => {
    await db.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, season_id)
      select ${userId}, card_id, 'normal', true, ${seasonId} from season_cards
      where season_id = ${seasonId} and not (card_id = any(${sql.param(except)}::int[]))
    `);
  };

  it('lot coupé : pas de pack de saison, le pack de base ne donne pas d’XP', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_SEASONS'`);
    const { cookie, id } = await register();
    expect((await openSeason(cookie)).statusCode).toBe(409);
    await app.inject({
      method: 'POST',
      url: '/packs/open',
      headers: { cookie },
      payload: { packTypeId: 1, idempotencyKey: randomUUID() },
    });
    expect(await progress(id)).toBeUndefined();
  });

  it('stock du jour : les packs des créneaux passés, cartes liées de l’Édition Saison', async () => {
    // Missions qu'aucun de ces packs ne termine : l'XP mesurée est celle des packs seuls.
    await db.execute(sql`
      insert into economy_config (season_id, key, value)
      values (${seasonId}, 'missions.pool', ${JSON.stringify([
        { code: 'day_open_20', weight: 1 },
        { code: 'day_recycle_10', weight: 1 },
        { code: 'day_season_all', weight: 1 },
        { code: 'week_open_100', weight: 1 },
        { code: 'week_recycle_50', weight: 1 },
        { code: 'week_season_20', weight: 1 },
      ])}::jsonb)
    `);
    onTestFinished(() =>
      db
        .execute(
          sql`delete from economy_config where season_id = ${seasonId} and key = 'missions.pool'`,
        )
        .then(() => undefined),
    );
    const { cookie, id } = await register();
    const first = await openSeason(cookie);
    expect(first.statusCode).toBe(200);
    // Anti-fuite : rien sur les cartes avant la révélation.
    expect(first.json().cards).toBeUndefined();
    expect(first.json().total).toBe(5);
    expect((await openSeason(cookie)).statusCode).toBe(200);
    expect((await openSeason(cookie)).json()).toEqual({ error: 'no_season_packs' });
    // Rien dans la collection avant la révélation.
    const { rows: before } = await db.execute(
      sql`select 1 from user_cards where user_id = ${id} and season_id is not null`,
    );
    expect(before).toHaveLength(0);

    const drawn = await revealAll(cookie, first.json().openingId);
    expect(drawn).toHaveLength(5);
    expect(new Set(drawn.map((c) => c.cardId)).size).toBe(5);
    // Le thème suit la carte (20/12) : sans lui, une carte de S1 s'affiche en PRESS START.
    const { rows: themes } = await db.execute<{ theme_slug: string }>(
      sql`select theme_slug from seasons where id = ${seasonId}`,
    );
    for (const c of drawn) expect(c.season?.theme).toBe(themes[0]!.theme_slug);
    const { rows } = await db.execute<{ is_bound: boolean; season_id: number }>(
      sql`select is_bound, season_id from user_cards where user_id = ${id} and season_id is not null`,
    );
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.is_bound && r.season_id === seasonId)).toBe(true);
    // 5 XP par pack de saison.
    expect(await progress(id)).toMatchObject({ xp: 10, packs_opened: 2 });

    // 12 h : un pack de plus ; le lendemain, le stock repart de zéro.
    now = new Date('2026-10-12T10:30:00Z');
    expect((await openSeason(cookie)).statusCode).toBe(200);
    expect((await openSeason(cookie)).statusCode).toBe(409);
    now = new Date('2026-10-13T03:00:00Z');
    expect((await openSeason(cookie)).statusCode).toBe(200);
  });

  it('packs bonus quand le stock du jour est vide', async () => {
    const { cookie, id } = await register();
    await openSeason(cookie);
    await openSeason(cookie);
    await db.execute(
      sql`update user_seasons set bonus_packs = 1 where user_id = ${id} and season_id = ${seasonId}`,
    );
    expect((await openSeason(cookie)).statusCode).toBe(200);
    expect((await progress(id))!.bonus_packs).toBe(0);
    expect((await openSeason(cookie)).statusCode).toBe(409);
  });

  it('un doublon de saison devient des jetons (barème par rareté)', async () => {
    const { cookie, id } = await register();
    await ownSeasonCards(id);
    const opened = await openSeason(cookie);
    const drawn = await revealAll(cookie, opened.json().openingId);
    const perDup = { starter: 1, bonus: 1, combo: 3, boss: 8, final: 20, hof: 50 };
    const expected = drawn.reduce((a, c) => a + perDup[c.rarity], 0);
    expect((await progress(id))!.tokens).toBe(expected);
    const { rows } = await db.execute<{ n: number }>(
      sql`select sum(quantity)::int as n from user_cards where user_id = ${id} and season_id = ${seasonId}`,
    );
    expect(rows[0]!.n).toBe(SET_SIZE);
  });

  it('protection anti-doublon et set complet daté', async () => {
    const { cookie, id } = await register();
    const missing = cardOf('hof', 6);
    await ownSeasonCards(id, [missing]);
    // 35/36 = 97 % : le 1er pack du jour contient forcément la carte qui manque.
    const opened = await openSeason(cookie);
    const drawn = await revealAll(cookie, opened.json().openingId);
    expect(drawn.map((c) => c.cardId)).toContain(missing);
    const rule = await db.execute<{ rule: string }>(
      sql`select rule from pack_draw_log where opening_id = ${opened.json().openingId}`,
    );
    expect(rule.rows[0]!.rule).toBe('anti-doublon (2 cartes qui manquent)');
    const p = await progress(id);
    expect(p!.completed_at).not.toBeNull();
    expect(new Date(p!.completed_at!).toISOString()).toBe(now.toISOString());
  });

  it('Hall of Fame garanti au 120e pack sans Hall of Fame', async () => {
    const { cookie, id } = await register();
    await openSeason(cookie);
    await db.execute(
      sql`update user_seasons set packs_since_hof = 119 where user_id = ${id} and season_id = ${seasonId}`,
    );
    const opened = await openSeason(cookie);
    const drawn = await revealAll(cookie, opened.json().openingId);
    expect(drawn.some((c) => c.rarity === 'hof')).toBe(true);
    expect((await progress(id))!.packs_since_hof).toBe(0);
    // Journal (audit A3) : 5e emplacement garanti à 100 %, compteur 119 → 0.
    const log = await db.execute<{
      category: string;
      odds: Record<string, number>[];
      pity_before: number;
      pity_after: number;
      expected: Record<string, number>;
    }>(sql`select * from pack_draw_log where opening_id = ${opened.json().openingId}`);
    expect(log.rows[0]).toMatchObject({ category: 'saison', pity_before: 119, pity_after: 0 });
    expect(log.rows[0]!.odds[4]).toEqual({ hof: 100 });
    expect(log.rows[0]!.expected.hof).toBeGreaterThanOrEqual(1);
  });

  it('passe : XP du pack de base, paliers franchis payés tout de suite', async () => {
    const { cookie, id } = await register();
    await app.inject({
      method: 'POST',
      url: '/packs/open',
      headers: { cookie },
      payload: { packTypeId: 1, idempotencyKey: randomUUID() },
    });
    expect((await progress(id))!.xp).toBe(1);
    // 136 + 5 = 141 : palier 1 (50 jetons).
    await db.execute(
      sql`update user_seasons set xp = 136 where user_id = ${id} and season_id = ${seasonId}`,
    );
    await openSeason(cookie);
    expect(await progress(id)).toMatchObject({ xp: 141, tier: 1, tokens: 50 });
    // Palier 3 = un pack de saison : notification pour le toast et la cloche (retour #10).
    await db.execute(
      sql`update user_seasons set xp = 415, tier = 2 where user_id = ${id} and season_id = ${seasonId}`,
    );
    const before = (await progress(id))!.bonus_packs;
    await openSeason(cookie);
    expect(await progress(id)).toMatchObject({ tier: 3, bonus_packs: before + 1 });
    const { rows: notes } = await db.execute<{ payload: unknown }>(
      sql`select payload from notifications where user_id = ${id} and kind = 'season_packs'`,
    );
    expect(notes.map((n) => n.payload)).toEqual([{ amount: 1, source: 'pass', tier: 3 }]);
  });

  it('passe : 10 XP par mission du jour, 40 par mission de la semaine', async () => {
    const { cookie, id } = await register();
    // 19 h : les 4 créneaux sont passés. Missions de saison posées sur le 1er emplacement.
    now = new Date('2026-10-12T17:00:00Z');
    await app.inject({ url: '/missions', headers: { cookie } });
    // Les autres emplacements : des missions que l'ouverture ne fait pas avancer.
    await db.execute(sql`
      update user_missions set code = case period when 'week' then 'week_recycle_50' else 'day_recycle_10' end
      where user_id = ${id} and period in ('day', 'week') and slot > 0
    `);
    await db.execute(sql`
      update user_missions set code = 'day_season_all', target = 4, progress = 0
      where user_id = ${id} and period = 'day' and slot = 0
    `);
    await db.execute(sql`
      update user_missions set code = 'week_season_20', target = 20, progress = 18
      where user_id = ${id} and period = 'week' and slot = 0
    `);
    for (let i = 0; i < 4; i++) expect((await openSeason(cookie)).statusCode).toBe(200);
    // 4 packs (20) + mission du jour (10) + mission de la semaine (40).
    expect((await progress(id))!.xp).toBe(70);
  });

  it('hors des jours de jeu (transition) : plus de pack de saison ni d’XP', async () => {
    const { cookie, id } = await register();
    now = new Date('2026-11-10T10:00:00Z');
    expect((await openSeason(cookie)).json()).toEqual({ error: 'no_season' });
    await app.inject({
      method: 'POST',
      url: '/packs/open',
      headers: { cookie },
      payload: { packTypeId: 1, idempotencyKey: randomUUID() },
    });
    expect(await progress(id)).toBeUndefined();
  });

  it('GET /season : stock du jour, passe, set ; cadeau de la 1re semaine versé', async () => {
    const { cookie, id } = await register();
    await db.execute(
      sql`insert into user_rewards (user_id, kind, amount, reason) values (${id}, 'season_packs', 2, 'first_week')`,
    );
    const res = await app.inject({ url: '/season', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      season: { code: 'S0', name: 'PRESS START', playing: true },
      packTypeId: seasonPackId,
      daily: { available: 2, arrived: 2, perDay: 4 },
      bonusPacks: 2,
      set: { total: SET_SIZE, owned: 0 },
      pass: { xp: 0, tier: 0, tiers: 40, xpPerTier: 140 },
      pixels: { balance: 0, packCost: 100, weeklyLimit: 3, boughtThisWeek: 0 },
    });
    expect(res.json().daily.nextAt).toBe('2026-10-12T10:00:00.000Z');
    // Versé une seule fois.
    const again = await app.inject({ url: '/season', headers: { cookie } });
    expect(again.json().bonusPacks).toBe(2);
    const cardsRes = await app.inject({ url: '/season/cards', headers: { cookie } });
    expect(cardsRes.json().cards).toHaveLength(SET_SIZE);
    expect(cardsRes.json().cards[0]).toMatchObject({ number: 1, owned: false, craftCost: 20 });
  });

  it('GET /season : 404 quand le lot est coupé', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_SEASONS'`);
    const { cookie } = await register();
    expect((await app.inject({ url: '/season', headers: { cookie } })).statusCode).toBe(404);
  });

  it('jetons : fabriquer une carte qui manque, jamais une carte déjà là', async () => {
    const { cookie, id } = await register();
    await app.inject({ url: '/season', headers: { cookie } });
    await db.execute(
      sql`update user_seasons set tokens = 100 where user_id = ${id} and season_id = ${seasonId}`,
    );
    const craft = (cardId: number) =>
      app.inject({
        method: 'POST',
        url: '/season/craft',
        headers: { cookie },
        payload: { cardId },
      });
    expect((await craft(cardOf('boss'))).json()).toEqual({ error: 'not_enough_tokens' });
    expect((await craft(cardOf('combo'))).json()).toEqual({ cost: 80, tokens: 20 });
    expect((await craft(cardOf('combo'))).json()).toEqual({ error: 'already_owned' });
    expect((await craft(9999)).statusCode).toBe(404);
    const { rows } = await db.execute(
      sql`select 1 from user_cards where user_id = ${id} and season_id = ${seasonId} and is_bound`,
    );
    expect(rows).toHaveLength(1);
  });

  it('Pixels : un pack de saison pour 100, 3 par semaine, avec notification', async () => {
    const { cookie, id } = await register();
    await app.inject({ url: '/season', headers: { cookie } });
    await db.execute(
      sql`update user_seasons set pixels = 450 where user_id = ${id} and season_id = ${seasonId}`,
    );
    const buy = () =>
      app.inject({ method: 'POST', url: '/season/pixel-pack', headers: { cookie } });
    expect((await buy()).json()).toEqual({ pixels: 350, boughtThisWeek: 1, seasonPack: true });
    await buy();
    await buy();
    expect((await buy()).json()).toEqual({ error: 'pixel_weekly_limit' });
    // Retour #10 : des packs de saison (bonus), plus des packs classiques.
    const { rows } = await db.execute<{ packs_available: number; bonus_packs: number }>(sql`
      select u.packs_available, s.bonus_packs from users u
      join user_seasons s on s.user_id = u.id and s.season_id = ${seasonId}
      where u.id = ${id}
    `);
    expect(rows[0]).toMatchObject({ packs_available: 10, bonus_packs: 3 });
    const { rows: notes } = await db.execute<{ payload: { source: string; amount: number } }>(
      sql`select payload from notifications where user_id = ${id} and kind = 'season_packs'`,
    );
    expect(notes.filter((n) => n.payload.source === 'pixels')).toHaveLength(3);
    // Toast du jeu : les packs reçus passent par la même route que les succès.
    const recent = await app.inject({
      url: `/achievements/recent?since=${encodeURIComponent('2000-01-01T00:00:00Z')}`,
      headers: { cookie },
    });
    expect(recent.json().items).toContainEqual({
      kind: 'season_packs',
      label: '+1 pack de saison',
      shards: 0,
      source: 'pixels',
    });
    // La semaine suivante, ça repart.
    now = new Date('2026-10-19T08:00:00Z');
    expect((await buy()).json()).toEqual({ pixels: 50, boughtThisWeek: 1, seasonPack: true });
  });

  it('lots coupés : Pixels en pack classique, pas de notification de pack', async () => {
    await db.execute(sql`
      update feature_flags set enabled = false
      where key in ('FEATURE_PIXEL_SEASON_PACKS', 'FEATURE_PACK_NOTICES')
    `);
    const { cookie, id } = await register();
    await app.inject({ url: '/season', headers: { cookie } });
    await db.execute(
      sql`update user_seasons set pixels = 100 where user_id = ${id} and season_id = ${seasonId}`,
    );
    const r = await app.inject({ method: 'POST', url: '/season/pixel-pack', headers: { cookie } });
    expect(r.json()).toMatchObject({ seasonPack: false });
    const { rows } = await db.execute<{ packs_available: number; bonus_packs: number }>(sql`
      select u.packs_available, s.bonus_packs from users u
      join user_seasons s on s.user_id = u.id and s.season_id = ${seasonId}
      where u.id = ${id}
    `);
    expect(rows[0]!.packs_available).toBe(11);
    const { rows: notes } = await db.execute(
      sql`select 1 from notifications where user_id = ${id} and kind = 'season_packs'`,
    );
    expect(notes).toHaveLength(0);
  });

  it('stock +1 pour l’Or, +2 pour l’Or rapide de la saison précédente (FEATURE_GOLD_STOCK)', async () => {
    const { cookie, id } = await register();
    const max = async () =>
      (await app.inject({ url: '/me', headers: { cookie } })).json().packsMax as number;
    expect(await max()).toBe(10);
    // Palier Or rapide obtenu ; une fois la saison terminée, le bonus s'applique.
    await db.execute(sql`
      insert into season_tier_claims (user_id, season_id, tier)
      values (${id}, ${seasonId}, 'gold'), (${id}, ${seasonId}, 'goldFast')
    `);
    expect(await max()).toBe(10);
    now = new Date('2026-11-20T10:00:00Z');
    expect(await max()).toBe(12);
    await db.execute(
      sql`update feature_flags set enabled = false where key = 'FEATURE_GOLD_STOCK'`,
    );
    expect(await max()).toBe(10);
  });

  it('saison sans date de fin : les packs tombent toujours, la page n’affiche pas de fin', async () => {
    await db.execute(
      sql`update seasons set play_ends_at = null, ends_at = null where id = ${seasonId}`,
    );
    try {
      const { cookie } = await register();
      now = new Date('2027-03-10T19:00:00Z');
      expect((await openSeason(cookie)).statusCode).toBe(200);
      const res = await app.inject({ url: '/season', headers: { cookie } });
      expect(res.json().season).toMatchObject({ playing: true, playEndsAt: null, endsAt: null });
      expect(res.json().daily).toMatchObject({ arrived: 4, available: 3 });
    } finally {
      await db.execute(sql`
        update seasons set play_ends_at = '2026-11-08T23:00:00Z', ends_at = '2026-11-15T23:00:00Z'
        where id = ${seasonId}
      `);
    }
  });

  it('version Saison : sa rareté de saison au classeur et sur la fiche, la classique à part', async () => {
    const { cookie, id } = await register();
    const card = cardOf('boss');
    // Boss en classique, Combo dans le set de la saison.
    await db.execute(
      sql`update season_cards set rarity = 'combo' where season_id = ${seasonId} and card_id = ${card}`,
    );
    try {
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, season_id)
        values (${id}, ${card}, 'normal', true, ${seasonId}), (${id}, ${card}, 'normal', false, null)
      `);
      // Classeur = classique seulement ; la version Saison est dans l'album S0, avec un lien.
      const codex = await app.inject({ url: '/collection?view=full', headers: { cookie } });
      const copies = codex.json().cards.filter((c: { cardId: number }) => c.cardId === card);
      expect(
        copies.map((c: { rarity: string; season: unknown; alsoInSeasons: string[] }) => [
          c.rarity,
          Boolean(c.season),
          c.alsoInSeasons,
        ]),
      ).toEqual([['boss', false, ['S0']]]);
      const album = await app.inject({ url: '/albums/S0', headers: { cookie } });
      const inAlbum = album
        .json()
        .cards.find((c: { card: { cardId: number } }) => c.card.cardId === card);
      expect(inAlbum).toMatchObject({ owned: true, card: { rarity: 'combo' } });
      const seasonView = await app.inject({
        url: `/cards/${card}?version=S0`,
        headers: { cookie },
      });
      expect(seasonView.json()).toMatchObject({
        rarity: 'combo',
        version: 'S0',
        season: { code: 'S0' },
        versions: [
          { key: 'classic', rarity: 'boss' },
          { key: 'S0', rarity: 'combo' },
        ],
      });
      expect(seasonView.json().owned).toHaveLength(1);
      expect(seasonView.json().owned[0].isBound).toBe(true);
      expect(seasonView.json().odds[0].combo).toBe(15);
      const classic = await app.inject({ url: `/cards/${card}`, headers: { cookie } });
      expect(classic.json()).toMatchObject({ rarity: 'boss', version: 'classic', odds: null });
      expect(classic.json().owned).toHaveLength(1);
      expect(classic.json().owned[0].isBound).toBe(false);
    } finally {
      await db.execute(
        sql`update season_cards set rarity = 'boss' where season_id = ${seasonId} and card_id = ${card}`,
      );
    }
  });

  it('missions de la saison : seules celles de missions.pool (poids > 0) sont tirées', async () => {
    const pool = [
      { code: 'day_season_all', weight: 5 },
      { code: 'day_combo', weight: 1 },
      { code: 'day_new_3', weight: 1 },
      { code: 'day_open_10', weight: 0 },
      { code: 'week_season_20', weight: 1 },
      { code: 'week_boss_3', weight: 1 },
      { code: 'week_new_30', weight: 1 },
    ];
    await db.execute(sql`
      insert into economy_config (season_id, key, value)
      values (${seasonId}, 'missions.pool', ${JSON.stringify(pool)}::jsonb)
    `);
    try {
      const { cookie } = await register();
      const res = await app.inject({ url: '/missions', headers: { cookie } });
      expect(res.statusCode).toBe(200);
      const missions = res.json().missions as { code: string; period: string }[];
      const day = missions
        .filter((m) => m.period === 'day')
        .map((m) => m.code)
        .sort();
      const week = missions
        .filter((m) => m.period === 'week')
        .map((m) => m.code)
        .sort();
      expect(day).toEqual(['day_combo', 'day_new_3', 'day_season_all']);
      expect(week).toEqual(['week_boss_3', 'week_new_30', 'week_season_20']);
    } finally {
      await db.execute(
        sql`delete from economy_config where season_id = ${seasonId} and key = 'missions.pool'`,
      );
    }
  });

  it('classeur et album séparés : une version Saison ne débloque rien en classique', async () => {
    const { cookie, id } = await register();
    const card = cardOf('hof');
    // Le joueur n'a que la version Saison de ce Hall of Fame.
    await db.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, season_id)
      values (${id}, ${card}, 'normal', true, ${seasonId})
    `);
    const codex = await app.inject({ url: '/collection', headers: { cookie } });
    expect(codex.json().total).toBe(0);
    // Fiche : la version classique n'est pas découverte (dos standard), la version Saison oui.
    const classic = (await app.inject({ url: `/cards/${card}`, headers: { cookie } })).json();
    expect(classic).toMatchObject({ discovered: false, owned: [] });
    const season = (
      await app.inject({ url: `/cards/${card}?version=S0`, headers: { cookie } })
    ).json();
    expect(season.discovered).toBe(true);
    // Catalogue et forge : pas découverte en classique (forge au prix d'une carte jamais tirée).
    const catalogue = (
      await app.inject({ url: '/catalogue?pageSize=100', headers: { cookie } })
    ).json();
    expect(catalogue.cards.find((c: { cardId: number }) => c.cardId === card).discovered).toBe(
      false,
    );
    const forge = (await app.inject({ url: `/forge/${card}`, headers: { cookie } })).json();
    expect(forge.discovered).toBe(false);
    // Jamais tirée : coût multiplié selon la rareté (Hall of Fame : × 1 pour l'instant).
    expect(forge.cost).toBeGreaterThanOrEqual(forge.baseCost);
    // Album : la carte y est, avec la progression de la saison.
    const albums = (await app.inject({ url: '/albums', headers: { cookie } })).json();
    expect(albums.albums[0]).toMatchObject({
      code: 'S0',
      owned: 1,
      total: SET_SIZE,
      current: true,
    });
  });

  it('pack classique : une carte déjà vue en Saison reste « nouvelle » en classique', async () => {
    const { cookie, id } = await register();
    await db.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, season_id)
      select ${id}, card_id, 'normal', true, ${seasonId} from season_cards where season_id = ${seasonId}
    `);
    const { rows: std } = await db.execute<{ id: number }>(
      sql`select id from pack_types where code = 'standard'`,
    );
    const opened = await app.inject({
      method: 'POST',
      url: '/packs/open',
      headers: { cookie },
      payload: { packTypeId: std[0]!.id, idempotencyKey: randomUUID() },
    });
    expect(opened.statusCode).toBe(200);
    const cards = await revealAll(cookie, opened.json().openingId);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => (c as { isNew?: boolean }).isNew)).toBe(true);
  });

  describe('récompenses de saison (lot 3b, FEATURE_SEASON_REWARDS)', () => {
    beforeEach(async () => {
      await db.execute(
        sql`insert into feature_flags (key, enabled) values ('FEATURE_SEASON_REWARDS', true)`,
      );
    });

    it('palier Bronze à 50 % du set : pack collection et badge, une seule fois', async () => {
      const { cookie, id } = await register();
      await app.inject({ url: '/season', headers: { cookie } });
      // 17 cartes sur 36, puis la 18e fabriquée : 50 %.
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, season_id)
        select ${id}, card_id, 'normal', true, ${seasonId} from season_cards
        where season_id = ${seasonId} order by number limit 17
      `);
      await db.execute(
        sql`update user_seasons set tokens = 1000 where user_id = ${id} and season_id = ${seasonId}`,
      );
      const { rows: missing } = await db.execute<{ card_id: number }>(sql`
        select card_id from season_cards sc where season_id = ${seasonId}
          and not exists (select 1 from user_cards uc where uc.user_id = ${id} and uc.card_id = sc.card_id)
        order by number limit 2
      `);
      const craft = (cardId: number) =>
        app.inject({
          method: 'POST',
          url: '/season/craft',
          headers: { cookie },
          payload: { cardId },
        });
      expect((await craft(missing[0]!.card_id)).statusCode).toBe(200);
      const view = (await app.inject({ url: '/season', headers: { cookie } })).json();
      expect(view.rewards.tiers.find((t: { key: string }) => t.key === 'bronze').claimed).toBe(
        true,
      );
      expect(view.rewards.collectionPacks).toBe(1);
      const { rows: cosmetics } = await db.execute(
        sql`select cosmetic_ref from user_cosmetics where user_id = ${id} and cosmetic_ref = 'S0:bronze:badge'`,
      );
      expect(cosmetics).toHaveLength(1);
      // Une carte de plus : pas de deuxième Bronze.
      expect((await craft(missing[1]!.card_id)).statusCode).toBe(200);
      expect(
        (await app.inject({ url: '/season', headers: { cookie } })).json().rewards.collectionPacks,
      ).toBe(1);
    });

    it('pack collection : 5 cartes liées hors du set de saison, au moins une Combo', async () => {
      const { cookie, id } = await register();
      await app.inject({ url: '/season', headers: { cookie } });
      const [type] = await db
        .insert(packTypes)
        .values({
          code: 'collection',
          name: 'Pack collection',
          filter: { collection: true },
          odds: perCardSlots({ starter: 100 }),
          bindsCards: true,
          isActive: false,
        })
        .onConflictDoUpdate({ target: packTypes.code, set: { isActive: false } })
        .returning();
      // Starter et Combo hors du set de saison le temps du test.
      const out = [
        ...[1, 2, 3, 4, 5, 6].map((n) => cardOf('starter', n)),
        ...[1, 2, 3].map((n) => cardOf('combo', n)),
      ];
      await db.execute(
        sql`delete from season_cards where season_id = ${seasonId} and card_id = any(${sql.param(out)}::int[])`,
      );
      try {
        await db.execute(
          sql`update user_seasons set collection_packs = 1 where user_id = ${id} and season_id = ${seasonId}`,
        );
        const opened = await app.inject({
          method: 'POST',
          url: '/packs/open',
          headers: { cookie },
          payload: { packTypeId: type!.id, idempotencyKey: randomUUID() },
        });
        expect(opened.statusCode).toBe(200);
        const drawn = (await revealAll(cookie, opened.json().openingId)) as {
          cardId: number;
          rarity: Rarity;
          isBound: boolean;
        }[];
        expect(drawn).toHaveLength(5);
        expect(drawn.every((c) => out.includes(c.cardId))).toBe(true);
        expect(drawn.every((c) => c.isBound)).toBe(true);
        expect(drawn.some((c) => c.rarity === 'combo')).toBe(true);
        // Plus de pack collection : refusé.
        const again = await app.inject({
          method: 'POST',
          url: '/packs/open',
          headers: { cookie },
          payload: { packTypeId: type!.id, idempotencyKey: randomUUID() },
        });
        expect(again.json()).toEqual({ error: 'no_collection_packs' });
      } finally {
        let n = 100;
        for (const cardId of out) {
          const rarity = RARITY_KEYS[Math.floor(cardId / 10)]!;
          await db
            .insert(seasonCards)
            .values({ seasonId, cardId, number: n, rarity, drawIdx: n++ });
        }
      }
    });

    it('participation : 20 packs de saison et palier 5, carte de saison numérotée', async () => {
      const { cookie, id } = await register();
      await app.inject({ url: '/season', headers: { cookie } });
      await db.execute(sql`
        update user_seasons set packs_opened = 19, xp = 5 * 140, tier = 5
        where user_id = ${id} and season_id = ${seasonId}
      `);
      expect((await openSeason(cookie)).statusCode).toBe(200);
      const view = (await app.inject({ url: '/season', headers: { cookie } })).json();
      expect(view.rewards.participation).toMatchObject({ packsOpened: 20, number: 1 });
      const { rows } = await db.execute(
        sql`select 1 from user_cosmetics where user_id = ${id} and cosmetic_ref = 'S0:seasonCard'`,
      );
      expect(rows).toHaveLength(1);
    });

    it('classement : les plus rapides, comptes d’avant la saison et vérifiés seulement', async () => {
      const a = await register('Rapide');
      const b = await register('Lent');
      const c = await register('Nouveau');
      for (const p of [a, b, c])
        await app.inject({ url: '/season', headers: { cookie: p.cookie } });
      await db.execute(sql`
        update users set created_at = '2026-10-01', email_verified_at = '2026-10-01'
        where id in (${a.id}, ${b.id})
      `);
      await db.execute(sql`update users set email_verified_at = '2026-10-01' where id = ${c.id}`);
      await db.execute(sql`
        update user_seasons set completed_at = case user_id
          when ${a.id} then '2026-10-20T10:00:00Z'::timestamptz
          when ${b.id} then '2026-10-21T10:00:00Z'::timestamptz
          else '2026-10-19T10:00:00Z'::timestamptz end
        where season_id = ${seasonId}
      `);
      const board = (
        await app.inject({ url: '/season/leaderboard', headers: { cookie: b.cookie } })
      ).json();
      // « Nouveau » a fini le premier, mais son compte date d'après le début : hors classement.
      expect(board.top.map((e: { username: string }) => e.username)).toEqual(['Rapide', 'Lent']);
      expect(board.me).toMatchObject({ rank: 2 });
    });
  });

  it('factions : camp choisi une fois, points au pack, aux cartes de son camp révélées, ×2 sur le front', async () => {
    await db.execute(sql`
      insert into season_factions (season_id, slug, name, color) values
        (${seasonId}, 'nintendo', 'Nintendo', '#e60012'), (${seasonId}, 'sega', 'Sega', '#1b3f8b')
    `);
    // Les cartes paires sont Nintendo, les impaires Sega.
    await db.execute(sql`
      update season_cards set faction = case when card_id % 2 = 0 then 'nintendo' else 'sega' end
      where season_id = ${seasonId}
    `);
    try {
      const { cookie, id } = await register();
      let res = await app.inject({ method: 'GET', url: '/season/factions', headers: { cookie } });
      expect(res.json()).toMatchObject({ mine: null, canChoose: true, week: 1, front: null });
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/season/faction',
            headers: { cookie },
            payload: { slug: 'xbox' },
          })
        ).statusCode,
      ).toBe(404);
      res = await app.inject({
        method: 'POST',
        url: '/season/faction',
        headers: { cookie },
        payload: { slug: 'nintendo' },
      });
      expect(res.json()).toEqual({ mine: 'nintendo' });
      res = await app.inject({
        method: 'POST',
        url: '/season/faction',
        headers: { cookie },
        payload: { slug: 'sega' },
      });
      expect(res.json().error).toBe('faction_locked');
      // Thème de la saison décliné par faction : l'accent prend la couleur du camp (lisible).
      await db.execute(
        sql`insert into ui_themes (slug, name) values ('press-start', 'PRESS START') on conflict do nothing`,
      );
      const themes = (await app.inject({ url: '/themes', headers: { cookie } })).json();
      const rune = themes.themes.find((t: { slug: string }) => t.slug === 'press-start').vars.rune;
      expect(rune).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrastRatio(rune, '#120e1a')).toBeGreaterThanOrEqual(4.5);

      // Ouverture : 1 point de pack, rien sur les cartes tant qu'elles ne sont pas révélées.
      const opened = (await openSeason(cookie)).json();
      const points = async () =>
        (
          await db.execute<{ reason: string; n: number }>(sql`
            select reason, sum(points)::int as n from faction_points where user_id = ${id} group by reason order by reason
          `)
        ).rows;
      expect(await points()).toEqual([{ reason: 'season_pack', n: 1 }]);
      const revealed = await revealAll(cookie, opened.openingId);
      const own = new Set(revealed.map((c) => c.cardId).filter((c) => c % 2 === 0)).size;
      expect(await points()).toEqual([
        ...(own ? [{ reason: 'faction_card', n: own * 2 }] : []),
        { reason: 'season_pack', n: 1 },
      ]);

      // Front de la semaine 1 sur Nintendo : le pack suivant compte double.
      await db.execute(
        sql`insert into season_fronts (season_id, week, faction_slug) values (${seasonId}, 1, 'nintendo')`,
      );
      await openSeason(cookie);
      const pack = (await points()).find((p) => p.reason === 'season_pack')!;
      expect(pack.n).toBe(3);
      res = await app.inject({ method: 'GET', url: '/season/factions', headers: { cookie } });
      const board = res.json();
      expect(board.front).toBe('nintendo');
      expect(board.factions[0]).toMatchObject({ slug: 'nintendo', rank: 1, activePlayers: 1 });
      expect(board.factions[1]).toMatchObject({ slug: 'sega', points: 0, average: 0 });
    } finally {
      await db.execute(sql`delete from season_fronts where season_id = ${seasonId}`);
      await db.execute(sql`delete from season_factions where season_id = ${seasonId}`);
      await db.execute(sql`update season_cards set faction = null where season_id = ${seasonId}`);
    }
  });

  it('factions : changement de camp une fois par saison, points gardés par l’ancien camp', async () => {
    await db.execute(sql`
      insert into season_factions (season_id, slug, name, color) values
        (${seasonId}, 'nintendo', 'Nintendo', '#e60012'), (${seasonId}, 'sega', 'Sega', '#1b3f8b')
    `);
    try {
      const { cookie, id } = await register('Transfuge');
      const post = (url: string, slug: string) =>
        app.inject({ method: 'POST', url, headers: { cookie }, payload: { slug } });
      // Pas encore de camp : pas de changement possible.
      expect((await post('/season/faction/switch', 'sega')).json()).toEqual({
        error: 'faction_not_chosen',
      });
      await post('/season/faction', 'nintendo');
      await openSeason(cookie);
      let view = (await app.inject({ url: '/season/factions', headers: { cookie } })).json();
      expect(view.switch).toEqual({ allowed: true, refusal: null, lockDays: 7 });
      expect((await post('/season/faction/switch', 'nintendo')).json()).toEqual({
        error: 'faction_same',
      });
      expect((await post('/season/faction/switch', 'sega')).json()).toEqual({
        mine: 'sega',
        previous: 'nintendo',
      });
      // Une seule fois par saison.
      expect((await post('/season/faction/switch', 'nintendo')).json()).toEqual({
        error: 'faction_switch_used',
      });
      view = (await app.inject({ url: '/season/factions', headers: { cookie } })).json();
      expect(view).toMatchObject({
        mine: 'sega',
        switch: { allowed: false, refusal: 'faction_switch_used' },
      });
      // Les points du pack ouvert avant restent à Nintendo.
      const { rows } = await db.execute<{ faction_slug: string }>(
        sql`select distinct faction_slug from faction_points where user_id = ${id}`,
      );
      expect(rows).toEqual([{ faction_slug: 'nintendo' }]);
    } finally {
      await db.execute(sql`delete from season_factions where season_id = ${seasonId}`);
    }
  });
});

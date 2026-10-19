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
import { runReferrals } from '@pixpedia/db';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Parrainage (lot 8, `FEATURE_REFERRAL`, §22) : code, rattachement à l'inscription ou dans les
 * 7 jours, pack de bienvenue lié 30 jours, validation après 5 jours actifs, pack du parrain
 * plafonné à 1 par semaine, paliers, anti-abus (appareil, adresse, transferts).
 */
describe.skipIf(!url)('Parrainage (intégration, FEATURE_REFERRAL)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');
  const typeIds: Record<string, number> = {};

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
    for (const code of ['referral', 'welcome']) {
      const [t] = await db
        .insert(packTypes)
        .values({ code, name: code, odds: perCardSlots({ starter: 100 }), isActive: false })
        .returning();
      typeIds[code] = t!.id;
    }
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
      sql`truncate users, feature_flags, clans, economy_config, moderation_log, discord_accounts restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_REFERRAL', true), ('FEATURE_TRADES', true)`,
    );
    now = new Date('2026-10-20T08:00:00Z');
  });

  /** Joueur inscrit il y a `ageDays` jours (création de clan : compte de plus de 7 jours). */
  async function player(
    name: string,
    opts: { ageDays?: number; referralCode?: string; device?: string; ip?: string } = {},
  ) {
    const ageDays = opts.ageDays ?? 0;
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      headers: {
        'cf-connecting-ip':
          opts.ip ?? `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      },
      payload: {
        username: name,
        email: `${name}@test.fr`,
        password: 'mot-de-passe-solide',
        countryCode: 'FR',
        ageConfirmed: true,
        termsAccepted: true,
        ...(opts.referralCode ? { referralCode: opts.referralCode } : {}),
        ...(opts.device ? { device: opts.device } : {}),
      },
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
    const id = res.json().user.id as number;
    await db.execute(
      sql`update users set created_at = ${new Date(now.getTime() - ageDays * 86_400_000)} where id = ${id}`,
    );
    return { cookie: `${c.name}=${c.value}`, id, name, referral: res.json().referral };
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
  /** Jours actifs : une ouverture de pack par jour (Paris) depuis l'inscription. */
  async function activeDays(userId: number, from: Date, days: number) {
    for (let i = 0; i < days; i++) {
      await db.execute(sql`
        insert into pack_openings (user_id, pack_type_id, idempotency_key, cards, opened_at, revealed_count)
        values (${userId}, ${typeIds.referral}, ${randomUUID()}, '[]'::jsonb, ${new Date(from.getTime() + i * 86_400_000 + 3_600_000)}, 0)
      `);
    }
  }
  const pack = (cookie: string, code: 'referral' | 'welcome') =>
    call(cookie, 'POST', '/packs/open', {
      packTypeId: typeIds[code],
      idempotencyKey: randomUUID(),
    });

  it('code à l’inscription : pack de bienvenue aux cartes liées, parrain prévenu', async () => {
    const a = await player('Alice', { ageDays: 60 });
    const page = (await call(a.cookie, 'GET', '/referral')).json();
    expect(page.code).toMatch(/^[A-Z2-9]{8}$/);
    const b = await player('Bruno', { referralCode: page.code });
    expect(b.referral).toEqual({ referrer: 'Alice' });
    // Code invalide : l'inscription passe quand même.
    const c = await player('Chloe', { referralCode: 'ZZZZZZZZ' });
    expect(c.referral).toEqual({ error: 'referral_invalid' });
    const res = await pack(b.cookie, 'welcome');
    expect(res.statusCode).toBe(200);
    await call(b.cookie, 'POST', `/packs/openings/${res.json().openingId}/reveal-all`);
    const { rows } = await db.execute<{ is_bound: boolean; quantity: number }>(
      sql`select is_bound, quantity from user_cards where user_id = ${b.id}`,
    );
    expect(rows.reduce((n, r) => n + r.quantity, 0)).toBe(5);
    expect(rows.every((r) => r.is_bound)).toBe(true);
    expect((await pack(b.cookie, 'welcome')).json().error).toBe('no_referral_packs');
    const notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items[0]).toMatchObject({
      kind: 'referral',
      payload: { step: 'joined', from: 'Bruno' },
    });
    expect((await call(a.cookie, 'GET', '/referral')).json().referees).toMatchObject([
      { username: 'Bruno', status: 'pending', activeDays: 1 },
    ]);

    // Au bout de 30 jours, le job libère les cartes de bienvenue.
    now = new Date(now.getTime() + 31 * 86_400_000);
    await runReferrals(db, settings, now);
    const after = await db.execute<{ is_bound: boolean }>(
      sql`select is_bound from user_cards where user_id = ${b.id}`,
    );
    expect(after.rows.every((r) => !r.is_bound)).toBe(true);
  });

  it('choix du parrain dans les 7 jours, pas soi-même, pas deux fois', async () => {
    const a = await player('Alice', { ageDays: 60 });
    const code = (await call(a.cookie, 'GET', '/referral')).json().code;
    expect((await call(a.cookie, 'POST', '/referral', { code })).json().error).toBe(
      'referral_self',
    );
    const b = await player('Bruno', { ageDays: 3 });
    expect((await call(b.cookie, 'GET', '/referral')).json().canChoose).toBe(true);
    expect((await call(b.cookie, 'POST', '/referral', { code })).json()).toEqual({
      referrer: 'Alice',
    });
    expect((await call(b.cookie, 'POST', '/referral', { code })).json().error).toBe(
      'referral_already',
    );
    const late = await player('Tardif', { ageDays: 8 });
    expect((await call(late.cookie, 'POST', '/referral', { code })).json().error).toBe(
      'referral_too_late',
    );
  });

  it('validation après 5 jours actifs, un pack par semaine au parrain, paliers', async () => {
    await db.execute(sql`
      insert into economy_config (season_id, key, value)
      values (null, 'referral', ${JSON.stringify({ ...ECONOMY_DEFAULTS.referral, tiers: [{ count: 2, cosmetic: 'badge', title: 'Ambassadeur' }] })}::jsonb)
    `);
    const a = await player('Alice', { ageDays: 60 });
    const code = (await call(a.cookie, 'GET', '/referral')).json().code;
    const b = await player('Bruno', { referralCode: code });
    const c = await player('Chloe', { referralCode: code });
    await activeDays(b.id, now, 4);
    await activeDays(c.id, now, 5);
    now = new Date(now.getTime() + 8 * 86_400_000);
    let r = await runReferrals(db, settings, now);
    expect(r).toMatchObject({ validated: 1, packs: 1 });
    await activeDays(b.id, new Date(now.getTime() - 86_400_000), 1);
    r = await runReferrals(db, settings, now);
    // Bruno validé à son tour, mais le pack du parrain attend la semaine suivante.
    expect(r).toMatchObject({ validated: 1, packs: 0, tiers: 1 });
    const page = (await call(a.cookie, 'GET', '/referral')).json();
    expect(page).toMatchObject({ validated: 2, packsOwed: 1 });
    now = new Date(now.getTime() + 7 * 86_400_000);
    expect(await runReferrals(db, settings, now)).toMatchObject({ packs: 1 });
    const { rows } = await db.execute<{ referral_packs: number }>(
      sql`select referral_packs from users where id = ${a.id}`,
    );
    expect(rows[0]!.referral_packs).toBe(2);
    // Pack du parrain : cartes libres.
    const res = await pack(a.cookie, 'referral');
    await call(a.cookie, 'POST', `/packs/openings/${res.json().openingId}/reveal-all`);
    const cards = await db.execute<{ is_bound: boolean }>(
      sql`select is_bound from user_cards where user_id = ${a.id}`,
    );
    expect(cards.rows.length).toBeGreaterThan(0);
    expect(cards.rows.every((x) => !x.is_bound)).toBe(true);
    const cosm = await db.execute<{ cosmetic_ref: string }>(
      sql`select cosmetic_ref from user_cosmetics order by 1`,
    );
    expect(cosm.rows.map((x) => x.cosmetic_ref)).toEqual([
      'referral:recruit:title',
      'referral:recruit:title',
      'referral:tier:2:badge',
      'referral:tier:2:title',
    ]);
  });

  it('comptes liés : pas de parrainage entre eux, même lié après coup', async () => {
    const a = await player('Alice', { ageDays: 60 });
    const code = (await call(a.cookie, 'GET', '/referral')).json().code;
    const b = await player('Bruno', { ageDays: 3 });
    const c = await player('Chloe', { ageDays: 3 });
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('9', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('9', ${a.id}, true), ('9', ${b.id}, false)
    `);
    expect((await call(b.cookie, 'POST', '/referral', { code })).json().error).toBe(
      'linked_referral',
    );
    // Chloé est parrainée, puis liée au même Discord : refusé par le job.
    expect((await call(c.cookie, 'POST', '/referral', { code })).statusCode).toBe(200);
    await db.execute(sql`insert into discord_links (discord_id, user_id) values ('9', ${c.id})`);
    expect(await runReferrals(db, settings, now)).toMatchObject({ rejected: 1 });
  });

  it('anti-abus : même appareil refusé, même adresse au-delà de 3 en revue, pas d’échange 30 jours', async () => {
    const a = await player('Alice', { ageDays: 60, device: 'a'.repeat(32) });
    const code = (await call(a.cookie, 'GET', '/referral')).json().code;
    const twin = await player('Jumeau', { referralCode: code, device: 'a'.repeat(32) });
    const ip = '10.9.9.9';
    const same = [];
    for (const n of ['Coloc1', 'Coloc2', 'Coloc3', 'Coloc4'])
      same.push(await player(n, { referralCode: code, ip }));
    const r = await runReferrals(db, settings, now);
    expect(r).toMatchObject({ rejected: 1, review: 4 });
    const admin = await player('Admin');
    await db.execute(sql`update users set role = 'admin' where id = ${admin.id}`);
    admin.cookie = `${admin.cookie}; ${await staffCookie(db, admin.id)}`;
    const review = (await call(admin.cookie, 'GET', '/admin/referrals')).json().review;
    expect(review.map((x: { referee: string }) => x.referee).sort()).toEqual([
      'Coloc1',
      'Coloc2',
      'Coloc3',
      'Coloc4',
    ]);
    await call(admin.cookie, 'POST', `/admin/referrals/${review[0].id}`, { approve: true });
    await runReferrals(db, settings, now);
    const page = (await call(a.cookie, 'GET', '/referral')).json();
    const status = (u: string) =>
      page.referees.find((x: { username: string }) => x.username === u).status;
    expect(status('Jumeau')).toBe('rejected');
    expect(status(review[0].referee)).toBe('pending');
    // Pas d'échange entre parrain et filleul pendant 30 jours.
    await db.execute(
      sql`update users set created_at = ${new Date(now.getTime() - 20 * 86_400_000)} where id = ${twin.id}`,
    );
    await db.execute(
      sql`insert into user_cards (user_id, card_id, finish, is_bound, quantity) values (${a.id}, 1, 'normal', false, 2), (${twin.id}, 2, 'normal', false, 2)`,
    );
    const copy = async (u: number, card: number) =>
      Number(
        (
          await db.execute<{ id: number }>(
            sql`select id from user_cards where user_id = ${u} and card_id = ${card}`,
          )
        ).rows[0]!.id,
      );
    const res = await call(a.cookie, 'POST', '/trades', {
      to: 'Jumeau',
      give: [await copy(a.id, 1)],
      take: [await copy(twin.id, 2)],
    });
    expect(res.json().error).toBe('referral_transfer');
  });
});

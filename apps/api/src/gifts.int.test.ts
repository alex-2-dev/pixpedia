import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  adminGiftCards,
  AdminGiftError,
  cards,
  createDb,
  createSettings,
  games,
  series,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  DEFAULT_RARITY_PARAMS,
  ECONOMY_DEFAULTS,
  FAMILY_KEYS,
  RARITY_KEYS,
} from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { staffCookie } from './test-staff';

const url = process.env.TEST_DATABASE_URL;

/**
 * Dons de cartes (`FEATURE_GIFTS`, 06/12) : doublons libres seulement, reçus tout de suite,
 * limite du jour (envoyés ou reçus), pseudo retapé pour un Boss ou plus, jamais entre comptes
 * liés, profils fermés et blocages refusés.
 */
describe.skipIf(!url)('Dons de cartes (intégration, FEATURE_GIFTS)', () => {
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
      dropsPollMs: 100,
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
      sql`truncate users, feature_flags, economy_config, discord_accounts, bot_webhooks, moderation_log restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_TRADES', true), ('FEATURE_GIFTS', true)`,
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

  const copyOf = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return Number(rows[0]!.id);
  };
  const qty = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ n: number }>(
      sql`select coalesce(sum(quantity), 0)::int as n from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return rows[0]!.n;
  };
  // Cartes : rareté × 100 + n (Starter 1-5, Combo 201-205, Boss 301-305).
  const [starter, starter2, combo, boss] = [1, 2, 201, 301];

  it('offre des doublons libres, reçus tout de suite, avec notification et historique', async () => {
    const a = await player('alice', [
      [starter, 3],
      [combo, 2],
    ]);
    const b = await player('bruno');
    const res = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give: [await copyOf(a.id, starter), await copyOf(a.id, starter), await copyOf(a.id, combo)],
    });
    expect(res.statusCode).toBe(201);
    expect(await qty(a.id, starter)).toBe(1);
    expect(await qty(a.id, combo)).toBe(1);
    expect(await qty(b.id, starter)).toBe(2);
    expect(await qty(b.id, combo)).toBe(1);
    const { rows } = await db.execute<{ kind: string }>(
      sql`select kind from notifications where user_id = ${b.id}`,
    );
    expect(rows.map((r) => r.kind)).toContain('gift_received');
    const list = (await call(b.cookie, 'GET', '/gifts')).json();
    expect(list.today).toBe(1);
    expect(list.gifts[0]).toMatchObject({ from: 'alice', to: 'bruno', outgoing: false });
    expect(list.gifts[0].cards).toHaveLength(3);
    // La carte reçue est libre : Bruno peut la garder pour l'échange.
    const { rows: bound } = await db.execute<{ is_bound: boolean }>(
      sql`select is_bound from user_cards where user_id = ${b.id} and card_id = ${starter}`,
    );
    expect(bound[0]!.is_bound).toBe(false);
  });

  it('refuse le dernier exemplaire, une carte liée, et trop de cartes', async () => {
    const a = await player('alice', [
      [starter, 1],
      [starter2, 2, { isBound: true }],
      [combo, 9],
    ]);
    await player('bruno');
    for (const give of [[await copyOf(a.id, starter)], [await copyOf(a.id, starter2)]]) {
      const res = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('gift_copy_unavailable');
    }
    const c = await copyOf(a.id, combo);
    const res = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give: [c, c, c, c] });
    expect(res.json().error).toBe('gift_too_many');
  });

  it('jamais entre comptes liés, ni vers un profil fermé ou un joueur qui m’a bloqué', async () => {
    const a = await player('alice', [[starter, 5]]);
    const b = await player('bruno');
    const c = await player('carla');
    const d = await player('dan');
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('9', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('9', ${a.id}, true), ('9', ${b.id}, false)
    `);
    await db.execute(sql`insert into user_profiles (user_id, privacy) values (${c.id}, 'private')`);
    await db.execute(sql`insert into user_blocks (blocker, blocked) values (${d.id}, ${a.id})`);
    const give = [await copyOf(a.id, starter)];
    const linked = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
    expect(linked.json().error).toBe('gift_linked');
    for (const to of ['carla', 'dan']) {
      expect((await call(a.cookie, 'POST', '/gifts', { to, give })).statusCode).toBe(404);
    }
    expect(await qty(a.id, starter)).toBe(5);
  });

  it('compte trop récent refusé, limite du jour envoyés ou reçus', async () => {
    const a = await player('alice', [[starter, 20]]);
    const b = await player('bruno');
    await player('neo', [], 0);
    const give = [await copyOf(a.id, starter)];
    expect((await call(a.cookie, 'POST', '/gifts', { to: 'neo', give })).json().error).toBe(
      'trade_account_too_new',
    );
    const limit = ECONOMY_DEFAULTS.trades.dailyLimit;
    for (let i = 0; i < limit; i++) {
      expect((await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give })).statusCode).toBe(201);
    }
    const over = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
    expect(over.json().error).toBe('gift_daily_limit');
    // Le lendemain, c'est reparti.
    now = new Date(now.getTime() + 86_400_000);
    expect((await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give })).statusCode).toBe(201);
    expect(await qty(b.id, starter)).toBe(limit + 1);
  });

  it('Boss ou plus : pseudo retapé, après un délai', async () => {
    const a = await player('alice', [[boss, 2]]);
    const b = await player('bruno');
    const give = [await copyOf(a.id, boss)];
    const first = await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give });
    expect(first.statusCode).toBe(428);
    const { confirm, partner } = first.json();
    expect(partner).toBe('bruno');
    now = new Date(now.getTime() + 5_000);
    const wrong = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give,
      confirm,
      username: 'brun',
    });
    expect(wrong.json().error).toBe('gift_confirm_username');
    const ok = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give,
      confirm,
      username: 'Bruno',
    });
    expect(ok.statusCode).toBe(201);
    expect(await qty(b.id, boss)).toBe(1);
  });

  it('fermé sans FEATURE_GIFTS', async () => {
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_GIFTS'`);
    const a = await player('alice', [[starter, 2]]);
    await player('bruno');
    const res = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give: [await copyOf(a.id, starter)],
    });
    expect(res.statusCode).toBe(404);
  });

  // --- Dons de l'équipe (12/12) ------------------------------------------------------------

  const bound = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ is_bound: boolean; quantity: number; finish: string }>(
      sql`select is_bound, quantity, finish from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return rows;
  };

  it('don de l’équipe : cartes liées par défaut, motif, notification, MP, journal ; à sec rien', async () => {
    const a = await player('alice');
    const b = await player('bruno');
    const base = {
      adminId: null,
      to: ['alice', 'BRUNO', 'fantome'],
      cards: [{ cardId: combo }, { cardId: boss, finish: 'holo' as const, count: 2 }],
      reason: 'Compensation panne du 12/12',
      now,
    };
    const dry = await adminGiftCards(db, { ...base, dryRun: true });
    expect(dry).toMatchObject({
      recipients: 2,
      notFound: ['fantome'],
      bound: true,
      applied: false,
    });
    expect(await qty(a.id, combo)).toBe(0);

    const r = await adminGiftCards(db, { ...base, dryRun: false });
    expect(r.applied).toBe(true);
    expect(await bound(b.id, boss)).toEqual([{ is_bound: true, quantity: 2, finish: 'holo' }]);
    expect(await bound(a.id, combo)).toEqual([{ is_bound: true, quantity: 1, finish: 'normal' }]);
    const { rows: gifts } = await db.execute<{
      from_user: number | null;
      reason: string;
      bound: boolean;
    }>(sql`select from_user, reason, bound from gifts order by id`);
    expect(gifts).toEqual([
      { from_user: null, reason: 'Compensation panne du 12/12', bound: true },
      { from_user: null, reason: 'Compensation panne du 12/12', bound: true },
    ]);
    const { rows: notes } = await db.execute<{ payload: { team: boolean } }>(
      sql`select payload from notifications where user_id = ${a.id} and kind = 'gift_received'`,
    );
    expect(notes[0]!.payload.team).toBe(true);
    const { rows: hooks } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from bot_webhooks where event = 'gift_received'`,
    );
    expect(hooks[0]!.n).toBe(2);
    const { rows: logs } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from moderation_log where action = 'gift_cards'`,
    );
    expect(logs[0]!.n).toBe(1);

    // Relance du même envoi : personne n'est servi deux fois.
    const again = await adminGiftCards(db, { ...base, dryRun: false, batch: r.batch });
    expect(again).toMatchObject({ recipients: 0, alreadyServed: 2 });
    expect(await qty(b.id, boss)).toBe(2);
  });

  it('don de l’équipe : libres sur option, tous les joueurs sauf les bannis, motif obligatoire', async () => {
    const a = await player('alice');
    const b = await player('bruno');
    await db.execute(sql`update users set banned_at = now() where id = ${b.id}`);
    const r = await adminGiftCards(db, {
      adminId: null,
      to: 'all',
      cards: [{ cardId: starter }],
      bound: false,
      reason: 'Événement de clôture S0',
      dryRun: false,
      now,
    });
    expect(r.recipients).toBe(1);
    expect(await bound(a.id, starter)).toEqual([
      { is_bound: false, quantity: 1, finish: 'normal' },
    ]);
    expect(await qty(b.id, starter)).toBe(0);
    await expect(
      adminGiftCards(db, {
        adminId: null,
        to: 'all',
        cards: [{ cardId: starter }],
        reason: ' ',
        dryRun: false,
        now,
      }),
    ).rejects.toBeInstanceOf(AdminGiftError);
    await expect(
      adminGiftCards(db, {
        adminId: null,
        to: 'all',
        cards: [{ cardId: 999999 }],
        reason: 'motif',
        dryRun: false,
        now,
      }),
    ).rejects.toThrow(/introuvable/);
    // Contrainte en base : un don sans joueur donneur exige un motif.
    await expect(
      db.execute(sql`insert into gifts (from_user, to_user) values (null, ${a.id})`),
    ).rejects.toThrow();
  });

  it('les dons de l’équipe ne comptent pas dans la limite du jour ; historique joueur', async () => {
    const a = await player('alice', [[starter, 9]]);
    const b = await player('bruno');
    for (let i = 0; i < 6; i++) {
      await adminGiftCards(db, {
        adminId: null,
        to: ['bruno'],
        cards: [{ cardId: combo }],
        reason: `lot ${i}`,
        dryRun: false,
        now,
      });
    }
    const res = await call(a.cookie, 'POST', '/gifts', {
      to: 'bruno',
      give: [await copyOf(a.id, starter)],
    });
    expect(res.statusCode).toBe(201);
    // Le don entre joueurs prévient aussi le bot (MP Discord).
    const { rows } = await db.execute<{ payload: { from: string; team: boolean } }>(
      sql`select payload from bot_webhooks where event = 'gift_received' order by id desc limit 1`,
    );
    expect(rows[0]!.payload).toMatchObject({ from: 'alice', team: false });
    const view = (await call(b.cookie, 'GET', '/gifts')).json();
    const team = view.gifts.find((g: { team: boolean }) => g.team);
    expect(team).toMatchObject({ from: null, reason: 'lot 5', bound: true, outgoing: false });
  });

  it('dashboard : historique filtrable, don réservé aux admins', async () => {
    const a = await player('alice', [[starter, 3]]);
    await player('bruno');
    const m = await player('modo');
    await db.execute(sql`update users set role = 'moderator' where id = ${m.id}`);
    await db.execute(sql`update users set role = 'admin' where id = ${a.id}`);
    const admin = `${a.cookie}; ${await staffCookie(db, a.id, now)}`;
    const modo = `${m.cookie}; ${await staffCookie(db, m.id, now)}`;
    await call(a.cookie, 'POST', '/gifts', { to: 'bruno', give: [await copyOf(a.id, starter)] });

    const body = { to: ['bruno'], cards: [{ cardId: combo }], reason: 'Récompense du tournoi' };
    // Le joueur seul (sans session du dashboard) et le modérateur ne donnent pas.
    expect((await call(a.cookie, 'POST', '/admin/gifts', body)).statusCode).toBe(401);
    expect((await call(modo, 'POST', '/admin/gifts', body)).statusCode).toBe(403);
    // Aperçu par défaut, puis don réel.
    const dry = (await call(admin, 'POST', '/admin/gifts', body)).json();
    expect(dry).toMatchObject({ applied: false, recipients: 1 });
    const done = await call(admin, 'POST', '/admin/gifts', { ...body, dryRun: false });
    expect(done.json()).toMatchObject({ applied: true, recipients: 1, bound: true });

    const all = (await call(modo, 'GET', '/admin/gifts')).json();
    expect(all.total).toBe(2);
    const team = (await call(modo, 'GET', '/admin/gifts?source=team')).json();
    expect(team.gifts).toHaveLength(1);
    expect(team.gifts[0]).toMatchObject({
      source: 'team',
      admin: 'alice',
      to: 'bruno',
      reason: 'Récompense du tournoi',
    });
    const byCard = (await call(modo, 'GET', `/admin/gifts?cardId=${starter}`)).json();
    expect(byCard.gifts).toHaveLength(1);
    expect(byCard.gifts[0]).toMatchObject({ source: 'player', from: 'alice' });
    const search = (await call(admin, 'GET', '/admin/gifts/cards?q=combo')).json();
    expect(search.cards.length).toBeGreaterThan(0);
  });
});

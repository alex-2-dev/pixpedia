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
import {
  DEFAULT_RARITY_PARAMS,
  ECONOMY_DEFAULTS,
  FAMILY_KEYS,
  RARITY_KEYS,
} from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';

const url = process.env.TEST_DATABASE_URL;

/**
 * Échanges carte contre carte (lot 6, `FEATURE_TRADES`) : doublons libres seulement, écart de
 * rareté, transaction tout ou rien, limite quotidienne, refus, expiration. Cartes : 5 par rareté.
 */
describe.skipIf(!url)('Échanges (intégration, FEATURE_TRADES)', () => {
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
      sql`truncate users, feature_flags, economy_config, discord_accounts restart identity cascade`,
    );
    await db.execute(
      sql`insert into feature_flags (key, enabled) values ('FEATURE_COMMUNITY', true), ('FEATURE_TRADES', true)`,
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

  /** Ligne d'exemplaires d'un joueur pour une carte (et une finition). */
  const copyOf = async (userId: number, cardId: number, finish = 'normal') => {
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from user_cards where user_id = ${userId} and card_id = ${cardId} and finish = ${finish}`,
    );
    return Number(rows[0]!.id);
  };
  const qty = async (userId: number, cardId: number) => {
    const { rows } = await db.execute<{ n: number }>(
      sql`select coalesce(sum(quantity), 0)::int as n from user_cards where user_id = ${userId} and card_id = ${cardId}`,
    );
    return rows[0]!.n;
  };
  const setTrades = (patch: Record<string, number | string | null>) =>
    db.execute(sql`
      insert into economy_config (season_id, key, value)
      values (null, 'trades', ${JSON.stringify({ ...ECONOMY_DEFAULTS.trades, ...patch })}::jsonb)
    `);

  it('comptes liés : seulement des doublons, jamais le dernier exemplaire', async () => {
    const a = await player('Alice', [
      [1, 2],
      [2, 1],
    ]);
    const b = await player('Bruno', [[3, 2]]);
    await db.execute(sql`insert into discord_accounts (discord_id, username) values ('9', 'x')`);
    await db.execute(sql`
      insert into discord_links (discord_id, user_id, is_primary)
      values ('9', ${a.id}, true), ('9', ${b.id}, false)
    `);
    // Doublon contre doublon : accepté.
    let res = await call(a.cookie, 'POST', '/trades', {
      to: 'Bruno',
      give: [await copyOf(a.id, 1)],
      take: [await copyOf(b.id, 3)],
    });
    expect(res.statusCode).toBe(201);
    expect((await call(b.cookie, 'POST', `/trades/${res.json().id}/accept`)).statusCode).toBe(200);
    expect(await qty(b.id, 1)).toBe(1);
    // Dernier exemplaire (carte 2) : refusé.
    res = await call(a.cookie, 'POST', '/trades', {
      to: 'Bruno',
      give: [await copyOf(a.id, 2)],
      take: [await copyOf(b.id, 3)],
    });
    expect(res.statusCode).toBe(409);
  });

  it('confirmation renforcée : céder un Boss ou plus demande le pseudo, après un délai', async () => {
    // Alice offre un Combo contre un Boss de Bruno : c'est Bruno qui cède le Boss.
    const a = await player('Alice', [[201, 2]]);
    const b = await player('Bruno', [[301, 2]]);
    const res = await call(a.cookie, 'POST', '/trades', {
      to: 'Bruno',
      give: [await copyOf(a.id, 201)],
      take: [await copyOf(b.id, 301)],
    });
    const id = res.json().id as number;
    const url = `/trades/${id}/accept`;

    // Premier appel : rien ne bouge, un jeton et le pseudo à retaper.
    let r = await call(b.cookie, 'POST', url);
    expect(r.statusCode).toBe(428);
    expect(r.json()).toMatchObject({ error: 'trade_confirm_required', partner: 'Alice' });
    const confirm = r.json().confirm as string;
    expect(await qty(b.id, 301)).toBe(2);

    // Clic réflexe : trop tôt.
    r = await call(b.cookie, 'POST', url, { confirm, username: 'Alice' });
    expect(r.json().error).toBe('trade_confirm_too_soon');
    now = new Date(now.getTime() + 3_000);
    // Mauvais pseudo, jeton d'un autre joueur ou falsifié : refusés.
    r = await call(b.cookie, 'POST', url, { confirm, username: 'Alicia' });
    expect(r.json().error).toBe('trade_confirm_username');
    r = await call(b.cookie, 'POST', url, { confirm: `${confirm}x`, username: 'Alice' });
    expect(r.statusCode).toBe(428);
    expect(await qty(b.id, 301)).toBe(2);

    // Bon pseudo (casse libre) : l'échange se fait.
    r = await call(b.cookie, 'POST', url, { confirm, username: ' alice ' });
    expect(r.json().status).toBe('accepted');
    expect([await qty(a.id, 301), await qty(b.id, 301)]).toEqual([1, 1]);
  });

  it('confirmation renforcée : sous le seuil ou coupée, acceptation directe', async () => {
    const a = await player('Alice', [[201, 3]]);
    const b = await player('Bruno', [
      [202, 2],
      [301, 2],
    ]);
    const offer = async (take: number) =>
      (
        await call(a.cookie, 'POST', '/trades', {
          to: 'Bruno',
          give: [await copyOf(a.id, 201)],
          take: [await copyOf(b.id, take)],
        })
      ).json().id as number;
    // Bruno cède un Combo : pas de confirmation.
    let id = await offer(202);
    expect((await call(b.cookie, 'POST', `/trades/${id}/accept`)).json().status).toBe('accepted');
    // Réglage à null : jamais de confirmation, même pour un Boss.
    await setTrades({ confirmFromRarity: null });
    id = await offer(301);
    expect((await call(b.cookie, 'POST', `/trades/${id}/accept`)).json().status).toBe('accepted');
  });

  it('lot coupé : pas d’échange', async () => {
    const a = await player('Alice');
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_TRADES'`);
    expect((await call(a.cookie, 'GET', '/trades')).statusCode).toBe(404);
  });

  it('proposition puis acceptation : les exemplaires changent de main', async () => {
    // Alice : 3 × Starter 1, 1 × Hall of Fame 501. Bruno : 2 × Bonus 101 (Holo).
    const a = await player('Alice', [
      [1, 3],
      [501, 1],
    ]);
    const b = await player('Bruno', [[101, 2, { finish: 'holo' }]]);
    const give = await copyOf(a.id, 1);
    const take = await copyOf(b.id, 101, 'holo');
    // Doublons de Bruno visibles (profil public) ; pas le dernier exemplaire d'Alice.
    const theirs = (await call(a.cookie, 'GET', '/trades/tradeable/Bruno')).json();
    expect(theirs.cards).toMatchObject([{ cardId: 101, available: 1, finish: 'holo' }]);
    const mine = (await call(a.cookie, 'GET', '/trades/tradeable')).json().cards;
    expect(mine.map((c: { cardId: number }) => c.cardId)).toEqual([1]);

    const res = await call(a.cookie, 'POST', '/trades', {
      to: 'Bruno',
      give: [give, give],
      take: [take],
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().id;
    const notes = (await call(b.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items[0]).toMatchObject({
      kind: 'trade_offer',
      payload: { from: 'Alice', tradeId: id },
    });
    const list = (await call(b.cookie, 'GET', '/trades')).json();
    expect(list.pending[0]).toMatchObject({ id, from: 'Alice', outgoing: false });
    expect(list.pending[0].give.map((c: { cardId: number }) => c.cardId)).toEqual([1, 1]);

    // Seul le joueur sollicité accepte.
    expect((await call(a.cookie, 'POST', `/trades/${id}/accept`)).statusCode).toBe(404);
    expect((await call(b.cookie, 'POST', `/trades/${id}/accept`)).json().status).toBe('accepted');
    expect([
      await qty(a.id, 1),
      await qty(a.id, 101),
      await qty(b.id, 1),
      await qty(b.id, 101),
    ]).toEqual([1, 1, 2, 1]);
    // La carte reçue garde sa finition et arrive libre.
    const { rows } = await db.execute<{ finish: string; is_bound: boolean }>(
      sql`select finish, is_bound from user_cards where user_id = ${a.id} and card_id = 101`,
    );
    expect(rows[0]).toEqual({ finish: 'holo', is_bound: false });
    await settleAchievements();
    const kinds = (await call(a.cookie, 'GET', '/me/notifications'))
      .json()
      .items.map((n: { kind: string }) => n.kind);
    expect(kinds).toContain('trade_accepted');
    expect((await call(b.cookie, 'POST', `/trades/${id}/accept`)).json().error).toBe(
      'trade_accepted',
    );
  });

  it('refus : dernier exemplaire, carte liée, écart de rareté, compte récent, profil privé', async () => {
    const a = await player('Alice', [
      [1, 2],
      [2, 2, { isBound: true }],
      [501, 1],
    ]);
    const b = await player('Bruno', [
      [502, 2],
      [102, 2],
    ]);
    const dup = await copyOf(a.id, 1);
    const hof = await copyOf(b.id, 502);
    const bonus = await copyOf(b.id, 102);
    const post = (body: unknown) => call(a.cookie, 'POST', '/trades', body);
    expect(
      (await post({ to: 'Bruno', give: [await copyOf(a.id, 501)], take: [hof] })).json().error,
    ).toBe('trade_copy_unavailable');
    expect(
      (await post({ to: 'Bruno', give: [await copyOf(a.id, 2)], take: [bonus] })).json().error,
    ).toBe('trade_copy_unavailable');
    // Deux fois le même doublon alors qu'il n'en a qu'un de trop.
    expect((await post({ to: 'Bruno', give: [dup, dup], take: [bonus] })).json().error).toBe(
      'trade_copy_unavailable',
    );
    const gap = (await post({ to: 'Bruno', give: [dup], take: [hof] })).json();
    expect(gap.error).toBe('trade_invalid');
    expect(gap.issues).toHaveLength(1);
    expect((await post({ to: 'Bruno', give: [dup], take: [bonus] })).statusCode).toBe(201);

    const young = await player('Jeune', [[3, 2]], 0);
    expect(
      (
        await call(young.cookie, 'POST', '/trades', {
          to: 'Bruno',
          give: [await copyOf(young.id, 3)],
          take: [bonus],
        })
      ).json().error,
    ).toBe('trade_account_too_new');
    await call(b.cookie, 'PUT', '/me/profile', {
      avatar: 'logo',
      avatarColor: '#4FE3D1',
      titleRef: null,
      privacy: 'private',
      hideActivity: false,
      showcase: [],
    });
    expect((await call(a.cookie, 'GET', '/trades/tradeable/Bruno')).statusCode).toBe(404);
  });

  it('tout ou rien : un exemplaire disparu fait échouer l’échange sans rien bouger', async () => {
    const a = await player('Alice', [[1, 2]]);
    const b = await player('Bruno', [[101, 2]]);
    const id = (
      await call(a.cookie, 'POST', '/trades', {
        to: 'Bruno',
        give: [await copyOf(a.id, 1)],
        take: [await copyOf(b.id, 101)],
      })
    ).json().id;
    // Alice recycle son doublon entre-temps.
    await db.execute(
      sql`update user_cards set quantity = 1 where user_id = ${a.id} and card_id = 1`,
    );
    expect((await call(b.cookie, 'POST', `/trades/${id}/accept`)).json().error).toBe(
      'trade_copy_unavailable',
    );
    expect([await qty(a.id, 1), await qty(b.id, 101), await qty(b.id, 1)]).toEqual([1, 2, 0]);
    expect((await call(a.cookie, 'GET', '/trades')).json().history[0].status).toBe('failed');
  });

  it('limite quotidienne, refus, annulation, expiration à 48 h', async () => {
    await setTrades({ dailyLimit: 1 });
    const a = await player('Alice', [[1, 5]]);
    const b = await player('Bruno', [[101, 5]]);
    const offer = async () =>
      (
        await call(a.cookie, 'POST', '/trades', {
          to: 'Bruno',
          give: [await copyOf(a.id, 1)],
          take: [await copyOf(b.id, 101)],
        })
      ).json().id as number;
    const [t1, t2, t3, t4] = [await offer(), await offer(), await offer(), await offer()];
    await call(b.cookie, 'POST', `/trades/${t1}/accept`);
    expect((await call(b.cookie, 'POST', `/trades/${t2}/accept`)).json().error).toBe(
      'trade_daily_limit',
    );
    await call(b.cookie, 'POST', `/trades/${t2}/close`);
    const kinds = (await call(a.cookie, 'GET', '/me/notifications'))
      .json()
      .items.map((n: { kind: string }) => n.kind);
    expect(kinds).toContain('trade_declined');
    await call(a.cookie, 'POST', `/trades/${t3}/close`);
    now = new Date(now.getTime() + 49 * 3_600_000);
    const history = (await call(a.cookie, 'GET', '/trades')).json().history;
    const status = (id: number) => history.find((t: { id: number }) => t.id === id).status;
    expect([status(t1), status(t2), status(t3), status(t4)]).toEqual([
      'accepted',
      'declined',
      'cancelled',
      'expired',
    ]);
  });

  it('l’édition tirée (remake) suit l’exemplaire échangé', async () => {
    const a = await player('Alice', [[1, 2]]);
    const b = await player('Bruno', [[101, 2]]);
    const give = await copyOf(a.id, 1);
    await db.execute(
      sql`insert into games (id, name, slug, is_known, status) values (9001, 'Remake', 'remake', true, 'eligible') on conflict do nothing`,
    );
    await db.execute(
      sql`insert into user_card_editions (user_card_id, game_id, quantity) values (${give}, 9001, 2)`,
    );
    const id = (
      await call(a.cookie, 'POST', '/trades', {
        to: 'Bruno',
        give: [give],
        take: [await copyOf(b.id, 101)],
      })
    ).json().id;
    expect((await call(b.cookie, 'POST', `/trades/${id}/accept`)).json()).toMatchObject({
      status: 'accepted',
    });
    const { rows } = await db.execute<{ user_id: number; quantity: number }>(sql`
      select uc.user_id, e.quantity from user_card_editions e join user_cards uc on uc.id = e.user_card_id
      where e.game_id = 9001 order by uc.user_id
    `);
    expect(rows).toEqual([
      { user_id: a.id, quantity: 1 },
      { user_id: b.id, quantity: 1 },
    ]);
  });

  it('succès : paliers atteints, éclats versés une fois, notification', async () => {
    await db.execute(sql`
      insert into economy_config (season_id, key, value) values (null, 'achievements', ${JSON.stringify(
        {
          ...ECONOMY_DEFAULTS.achievements,
          cards: [
            { target: 2, shards: 10 },
            { target: 100, shards: 30 },
          ],
          hof: [{ target: 1, shards: 50 }],
        },
      )}::jsonb)
    `);
    const a = await player('Alice', [
      [1, 1],
      [501, 1],
    ]);
    const view = (await call(a.cookie, 'GET', '/achievements')).json();
    const cards = view.metrics.find((m: { metric: string }) => m.metric === 'cards');
    expect(cards.value).toBe(2);
    expect(cards.tiers.map((t: { done: boolean }) => t.done)).toEqual([true, false]);
    expect(cards.next.target).toBe(100);
    expect(
      view.metrics.find((m: { metric: string }) => m.metric === 'hof').tiers[0].achievedAt,
    ).not.toBeNull();
    // 10 + 50 éclats, une seule fois même en rouvrant la page.
    await call(a.cookie, 'GET', '/achievements');
    const { rows } = await db.execute<{ shards: number }>(
      sql`select shards from users where id = ${a.id}`,
    );
    expect(rows[0]!.shards).toBe(60);
    const notes = (await call(a.cookie, 'GET', '/me/notifications')).json();
    expect(notes.items.filter((n: { kind: string }) => n.kind === 'achievement')).toHaveLength(2);
  });

  it('paliers de collection (01/11) : seulement avec leur lot, à part des succès Collection', async () => {
    await db.execute(sql`
      insert into economy_config (season_id, key, value) values (null, 'achievements', ${JSON.stringify(
        { ...ECONOMY_DEFAULTS.achievements, milestones: [{ target: 2, shards: 7 }] },
      )}::jsonb)
    `);
    const a = await player('Alice', [
      [1, 1],
      [501, 1],
    ]);
    const off = (await call(a.cookie, 'GET', '/achievements')).json();
    expect(off.metrics.some((m: { metric: string }) => m.metric === 'milestones')).toBe(false);
    await db.execute(sql`
      insert into feature_flags (key, enabled) values ('FEATURE_COLLECTION_MILESTONES', true)
      on conflict (key) do update set enabled = true
    `);
    try {
      const on = (await call(a.cookie, 'GET', '/achievements')).json();
      const m = on.metrics.find((x: { metric: string }) => x.metric === 'milestones');
      expect(m).toMatchObject({ title: 'Paliers de collection', value: 2 });
      expect(m.tiers[0]).toMatchObject({ done: true, label: 'Palier des 2 cartes' });
      const { rows } = await db.execute<{ delta: number }>(sql`
        select delta from currency_ledger where user_id = ${a.id} and delta = 7
      `);
      expect(rows).toHaveLength(1);
    } finally {
      await db.execute(sql`delete from feature_flags where key = 'FEATURE_COLLECTION_MILESTONES'`);
    }
  });

  it('bandeau en direct : les Hall of Fame des autres, sans les siens, masqués ni bloqués', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    const c = await player('Chloe');
    const d = await player('Dora');
    await call(c.cookie, 'PUT', '/me/profile', {
      avatar: 'logo',
      avatarColor: '#4FE3D1',
      titleRef: null,
      privacy: 'public',
      hideActivity: true,
      showcase: [],
    });
    await call(a.cookie, 'POST', '/blocks/Dora');
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const ctrl = new AbortController();
    const res = await fetch(`${address}/drops/stream`, {
      headers: { cookie: a.cookie },
      signal: ctrl.signal,
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    let text = '';
    const until = async (pred: () => boolean) => {
      const end = Date.now() + 5000;
      while (!pred() && Date.now() < end) {
        const { value } = await Promise.race([
          reader.read(),
          new Promise<{ value: undefined }>((r) => setTimeout(() => r({ value: undefined }), 300)),
        ]);
        if (value) text += new TextDecoder().decode(value);
      }
    };
    await new Promise((r) => setTimeout(r, 300)); // le lecteur note le dernier drop connu
    for (const u of [a, c, d, b]) {
      await db.execute(
        sql`insert into drop_events (kind, user_id, card_id) values ('card_drop_hof', ${u.id}, 501)`,
      );
    }
    await until(() => text.includes('Bruno'));
    ctrl.abort();
    const events = text
      .split('\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => JSON.parse(l.slice(6)));
    expect(events.map((e) => e.username)).toEqual(['Bruno']);
    expect(events[0]).toMatchObject({ cardId: 501, name: 'hof 1' });
  });
});

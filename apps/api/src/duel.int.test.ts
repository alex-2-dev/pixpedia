import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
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
  FAMILY_KEYS,
  RARITY_KEYS,
  perCardSlots,
  type Rarity,
} from '@pixpedia/shared';
import { buildApp } from './app';
import { settleAchievements } from './services/achievements';
import { resetQueue, tickDuels } from './services/duel';

const url = process.env.TEST_DATABASE_URL;

/**
 * Duel jouable (lot 4b, `FEATURE_DUEL`) : decks, duel contre un bot, minuteur et choix par
 * défaut, déconnexion, classé (Elo, pack de combat plafonné), tutoriel, pack de combat.
 * Cartes : 10 par rareté (`rarityIndex * 100 + n`), toutes connues.
 */
describe.skipIf(!url)('Duel (intégration, FEATURE_DUEL)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let settings: Settings;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let now = new Date('2026-10-20T08:00:00Z');
  let combatTypeId = 0;
  const cardOf = (rarity: Rarity, n: number) => RARITY_KEYS.indexOf(rarity) * 100 + n;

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
    const [combat] = await db
      .insert(packTypes)
      .values({
        code: 'combat',
        name: 'Pack de combat',
        filter: { combat: true },
        odds: perCardSlots({ starter: 100 }),
        isActive: false,
      })
      .returning();
    combatTypeId = combat!.id;
    for (const rarity of RARITY_KEYS) {
      for (let n = 1; n <= 10; n++) {
        const id = cardOf(rarity, n);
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
          atk: 20 + ((n * 7) % 70),
          def: 15 + ((n * 11) % 70),
          hp: 30 + ((n * 13) % 60),
          spd: 10 + ((n * 17) % 85),
          family: FAMILY_KEYS[n % 6]!,
        });
        await db.insert(drawPool).values({ packTypeId: standard!.id, rarity, idx: n, cardId: id });
      }
      await db.insert(drawPoolCounts).values({ packTypeId: standard!.id, rarity, n: 10 });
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
      sql`insert into feature_flags (key, enabled) values ('FEATURE_DUEL', true), ('FEATURE_ECONOMY', true)`,
    );
    now = new Date('2026-10-20T08:00:00Z');
    resetQueue();
  });

  async function player(name: string, owned = true) {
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
    // Collection : 2 exemplaires de chaque Starter et Bonus (deck de 15 cartes, coût ≤ 40).
    if (owned) {
      await db.execute(sql`
        insert into user_cards (user_id, card_id, finish, is_bound, quantity)
        select ${id}, c.id, 'normal', false, 2 from cards c where c.rarity in ('starter', 'bonus')
      `);
    }
    return { cookie: `${c.name}=${c.value}`, id };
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

  /** Deck valide : 10 Starter et 5 Bonus (coût 20). */
  const goodDeck = () => ({
    name: 'Deck test',
    cards: [
      ...Array.from({ length: 5 }, (_, i) => ({ cardId: cardOf('starter', i + 1), count: 2 })),
      ...Array.from({ length: 5 }, (_, i) => ({ cardId: cardOf('bonus', i + 1), count: 1 })),
    ],
  });
  async function deckOf(cookie: string) {
    const res = await call(cookie, 'POST', '/duel/decks', goodDeck());
    expect(res.statusCode).toBe(201);
    return res.json().id as number;
  }
  /** Joue le tour avec la première carte posable, en attaque. */
  async function play(cookie: string, duelId: number) {
    const v = (await call(cookie, 'GET', `/duels/${duelId}`)).json();
    return call(cookie, 'POST', `/duels/${duelId}/choice`, {
      turn: v.view.turn,
      play: v.view.me.playable[0] ?? null,
      position: 'attack',
    });
  }

  it('lot coupé : pas de duel', async () => {
    const a = await player('Alice');
    await db.execute(sql`update feature_flags set enabled = false where key = 'FEATURE_DUEL'`);
    expect((await call(a.cookie, 'GET', '/duel')).statusCode).toBe(404);
  });

  it('deck : refusé s’il n’est pas réglementaire ou pas possédé, enregistré sinon', async () => {
    const a = await player('Alice');
    let res = await call(a.cookie, 'POST', '/duel/decks', {
      ...goodDeck(),
      cards: goodDeck().cards.slice(1),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().issues).toContain('15 cartes attendues');
    res = await call(a.cookie, 'POST', '/duel/decks', {
      name: 'Trop cher',
      cards: [
        ...Array.from({ length: 5 }, (_, i) => ({ cardId: cardOf('hof', i + 1), count: 2 })),
        ...Array.from({ length: 5 }, (_, i) => ({ cardId: cardOf('starter', i + 1), count: 1 })),
      ],
    });
    expect(res.json().issues.some((x: string) => x.includes('pas assez possédée'))).toBe(true);
    expect(res.json().issues.some((x: string) => x.startsWith('coût'))).toBe(true);
    await deckOf(a.cookie);
    const hub = (await call(a.cookie, 'GET', '/duel')).json();
    expect(hub.decks).toHaveLength(1);
    expect(hub).toMatchObject({ rating: 1000, placementLeft: 5, combatPacks: 0 });
  });

  it('contre un bot : la partie va jusqu’au bout, sans jamais montrer la main adverse', async () => {
    const a = await player('Alice');
    const deck = await deckOf(a.cookie);
    const start = await call(a.cookie, 'POST', '/duels', { mode: 'bot', deckId: deck });
    expect(start.statusCode).toBe(201);
    const duelId = start.json().duelId;
    const first = (await call(a.cookie, 'GET', `/duels/${duelId}`)).json();
    expect(first.view.me.hand).toHaveLength(4);
    expect(first.view.opponent.hand).toBe(4);
    expect(first.deadline).toBeTruthy();
    for (let i = 0; i < 25; i++) {
      const r = await play(a.cookie, duelId);
      if (r.statusCode !== 200) break;
      now = new Date(now.getTime() + 5000);
    }
    const last = (await call(a.cookie, 'GET', `/duels/${duelId}`)).json();
    expect(last.status).toBe('over');
    expect(last.ratingDelta).toBeNull();
    // Entraînement : ni cotation ni pack.
    expect((await call(a.cookie, 'GET', '/duel')).json()).toMatchObject({
      games: 0,
      combatPacks: 0,
    });
  });

  it('temps écoulé : le tour se résout avec les choix par défaut', async () => {
    const a = await player('Alice');
    const duelId = (
      await call(a.cookie, 'POST', '/duels', { mode: 'bot', deckId: await deckOf(a.cookie) })
    ).json().duelId;
    now = new Date(now.getTime() + 11_000);
    expect(await tickDuels(db, settings, now)).toEqual([duelId]);
    const v = (await call(a.cookie, 'GET', `/duels/${duelId}`)).json();
    expect(v.view.turn).toBe(2);
    // Choix par défaut : la carte la moins chère, posée en parade (le bot peut l'avoir détruite
    // dans le même tour : on lit les événements, pas le terrain).
    expect(v.last.events).toContainEqual(
      expect.objectContaining({ type: 'position', side: 0, position: 'parry' }),
    );
    expect(
      v.last.events.some((e: { type: string; side?: number }) => e.type === 'pose' && e.side === 0),
    ).toBe(true);
  });

  it('classé entre deux joueurs : Elo, pack de combat plafonné, déconnexion', async () => {
    const a = await player('Alpha');
    const b = await player('Bravo');
    for (const p of [a, b]) {
      await db.execute(
        sql`insert into duel_ratings (user_id, season_key, games) values (${p.id}, 0, 5)`,
      );
    }
    const da = await deckOf(a.cookie);
    const db_ = await deckOf(b.cookie);
    const duelBetween = async () => {
      expect(
        (await call(a.cookie, 'POST', '/duels', { mode: 'ranked', deckId: da })).statusCode,
      ).toBe(202);
      const r = await call(b.cookie, 'POST', '/duels', { mode: 'ranked', deckId: db_ });
      expect(r.statusCode).toBe(201);
      // A, qui attendait, retrouve le même duel en relançant la file.
      const q = (await call(a.cookie, 'GET', `/duels/queue?deckId=${da}`)).json();
      expect(q.duelId).toBe(r.json().duelId);
      return r.json().duelId as number;
    };
    // A abandonne trois fois : B gagne, son 3e pack contre le même adversaire est refusé.
    for (let i = 0; i < 3; i++) {
      const id = await duelBetween();
      // Le choix verrouillé de B n'est jamais montré à A.
      await play(b.cookie, id);
      const seen = (await call(a.cookie, 'GET', `/duels/${id}`)).json();
      expect(seen.opponentLocked).toBe(true);
      expect(JSON.stringify(seen)).not.toContain('"pending"');
      expect((await call(a.cookie, 'POST', `/duels/${id}/forfeit`)).statusCode).toBe(200);
      now = new Date(now.getTime() + 60_000);
    }
    const hubB = (await call(b.cookie, 'GET', '/duel')).json();
    const hubA = (await call(a.cookie, 'GET', '/duel')).json();
    expect(hubB.combatPacks).toBe(2);
    expect(hubB.rating).toBeGreaterThan(1000);
    expect(hubA.rating).toBeLessThan(1000);
    expect(hubB.rating - 1000).toBe(1000 - hubA.rating);

    // Déconnexion : B ne donne plus signe de vie, A joue ; 30 s plus tard, B perd.
    const id = await duelBetween();
    await play(a.cookie, id);
    now = new Date(now.getTime() + 40_000);
    await tickDuels(db, settings, now);
    const v = (await call(a.cookie, 'GET', `/duels/${id}`)).json();
    expect(v).toMatchObject({ status: 'over', reason: 'forfeit', winner: v.side });
  });

  it('nouvelle saison : la cote repart à mi-chemin de la précédente, sans nouveau placement', async () => {
    const a = await player('Alice');
    // Saison passée (clé 999) : 1400 après 30 duels classés.
    await db.execute(
      sql`insert into duel_ratings (user_id, season_key, rating, peak, games) values (${a.id}, 999, 1400, 1450, 30)`,
    );
    const hub = (await call(a.cookie, 'GET', '/duel')).json();
    expect(hub).toMatchObject({ rating: 1200, placementLeft: 0, games: 0 });
  });

  it('défi entre joueurs : recherche, défi, acceptation, duel amical sans classement', async () => {
    const a = await player('Alice');
    const b = await player('Bruno');
    const da = await deckOf(a.cookie);
    const db_ = await deckOf(b.cookie);
    // Recherche par pseudo (sans casse) ; on ne se trouve pas soi-même.
    const foundRes = await call(a.cookie, 'GET', '/duel/players?q=bru');
    const found = foundRes.json();
    expect(found.players.map((p: { username: string }) => p.username)).toEqual(['Bruno']);
    expect((await call(a.cookie, 'GET', '/duel/players?q=ali')).json().players).toEqual([]);
    // Défi ; un second défi entre les mêmes joueurs est refusé tant que le premier attend.
    const sent = await call(a.cookie, 'POST', '/duel/challenges', {
      username: 'bruno',
      deckId: da,
    });
    expect(sent.statusCode).toBe(201);
    expect(
      (await call(b.cookie, 'POST', '/duel/challenges', { username: 'Alice', deckId: db_ })).json()
        .error,
    ).toBe('challenge_pending');
    const inbox = (await call(b.cookie, 'GET', '/duel/challenges')).json();
    expect(inbox.incoming).toMatchObject([{ from: 'Alice', status: 'pending' }]);
    // Bruno accepte avec son deck : duel amical, Alice le retrouve dans ses défis envoyés.
    const accepted = await call(
      b.cookie,
      'POST',
      `/duel/challenges/${inbox.incoming[0].id}/accept`,
      { deckId: db_ },
    );
    expect(accepted.statusCode).toBe(200);
    const duelId = accepted.json().duelId;
    const out = (await call(a.cookie, 'GET', '/duel/challenges')).json();
    expect(out.outgoing[0]).toMatchObject({ status: 'accepted', duelId });
    const v = (await call(a.cookie, 'GET', `/duels/${duelId}`)).json();
    expect(v).toMatchObject({ mode: 'friendly', opponent: 'Bruno' });
    // Fin par abandon : ni cotation ni pack.
    await call(b.cookie, 'POST', `/duels/${duelId}/forfeit`);
    expect((await call(a.cookie, 'GET', '/duel')).json()).toMatchObject({
      games: 0,
      combatPacks: 0,
    });
    // Revanche : Bruno apparaît dans les derniers adversaires.
    expect((await call(a.cookie, 'GET', '/duel/players?q=')).json().recent).toEqual(['Bruno']);
  });

  it('défi : refus, annulation, expiration au bout de 5 minutes', async () => {
    const a = await player('Alice');
    await player('Bruno');
    const b2 = await player('Chloe');
    const da = await deckOf(a.cookie);
    const toBruno = (
      await call(a.cookie, 'POST', '/duel/challenges', { username: 'Bruno', deckId: da })
    ).json();
    expect((await call(a.cookie, 'DELETE', `/duel/challenges/${toBruno.id}`)).statusCode).toBe(204);
    const toChloe = (
      await call(a.cookie, 'POST', '/duel/challenges', { username: 'Chloe', deckId: da })
    ).json();
    expect((await call(b2.cookie, 'DELETE', `/duel/challenges/${toChloe.id}`)).statusCode).toBe(
      204,
    );
    const again = (
      await call(a.cookie, 'POST', '/duel/challenges', { username: 'Chloe', deckId: da })
    ).json();
    now = new Date(now.getTime() + 6 * 60_000);
    expect((await call(b2.cookie, 'GET', '/duel/challenges')).json().incoming).toEqual([]);
    const late = await call(b2.cookie, 'POST', `/duel/challenges/${again.id}/accept`, {
      deckId: da,
    });
    expect(late.json().error).toBe('challenge_expired');
  });

  it('classé après le placement : pas de bot imposé, on attend un vrai joueur', async () => {
    const a = await player('Alice');
    await db.execute(
      sql`insert into duel_ratings (user_id, season_key, games) values (${a.id}, 0, 5)`,
    );
    const da = await deckOf(a.cookie);
    expect(
      (await call(a.cookie, 'POST', '/duels', { mode: 'ranked', deckId: da })).statusCode,
    ).toBe(202);
    // La page relance la recherche régulièrement : une minute d'attente, sans bot imposé.
    let q = { duelId: 0 as number | null, searching: 0, waitedSeconds: 0 };
    for (let i = 0; i < 12; i++) {
      now = new Date(now.getTime() + 5000);
      q = (await call(a.cookie, 'GET', `/duels/queue?deckId=${da}`)).json();
    }
    expect(q).toMatchObject({ duelId: null, searching: 1 });
    expect(q.waitedSeconds).toBeGreaterThanOrEqual(60);
    // Entraînement contre un bot difficile, à côté.
    await call(a.cookie, 'DELETE', '/duels/queue');
    const t = await call(a.cookie, 'POST', '/duels', { mode: 'bot', deckId: da, level: 'hard' });
    expect(t.statusCode).toBe(201);
    expect((await call(a.cookie, 'GET', `/duels/${t.json().duelId}`)).json().bot).toBe('hard');
  });

  it('tutoriel : scénario imposé, un pack de combat la première fois seulement', async () => {
    const a = await player('Alice', false);
    const finish = async () => {
      const id = (await call(a.cookie, 'POST', '/duels', { mode: 'tutorial' })).json().duelId;
      const v = (await call(a.cookie, 'GET', `/duels/${id}`)).json();
      expect(v.tutorialSteps).toHaveLength(8);
      expect(v.deadline).toBeNull();
      expect(v.view.koToWin).toBe(4);
      for (let t = 0; t < 5; t++) {
        // Même un choix « faux » (ou à l'ancienne, « defense ») suit le scénario.
        await call(a.cookie, 'POST', `/duels/${id}/choice`, { turn: t + 1, position: 'defense' });
      }
      return (await call(a.cookie, 'GET', `/duels/${id}`)).json();
    };
    const first = await finish();
    expect(first).toMatchObject({ status: 'over', winner: 0, rewarded: true });
    expect((await call(a.cookie, 'GET', '/duel')).json()).toMatchObject({
      combatPacks: 1,
      tutorial: { done: true },
    });
    const again = await finish();
    expect(again.rewarded).toBe(false);
    expect((await call(a.cookie, 'GET', '/duel')).json().combatPacks).toBe(1);
  });

  it('audit A3 : le pack de combat ne tire jamais un jeu retiré par la modération', async () => {
    const a = await player('Modo', false);
    // Un jeu sur deux en quarantaine depuis le dernier calcul de série (le pool n'est pas refait).
    await db.execute(sql`update games set status = 'quarantine' where id % 2 = 1`);
    try {
      await db.execute(sql`update users set combat_packs = 6 where id = ${a.id}`);
      for (let i = 0; i < 6; i++) {
        const res = await call(a.cookie, 'POST', '/packs/open', {
          packTypeId: combatTypeId,
          idempotencyKey: randomUUID(),
        });
        expect(res.statusCode).toBe(200);
      }
      const { rows } = await db.execute<{ status: string }>(sql`
        select g.status from pack_openings po, jsonb_array_elements(po.cards) e
        join games g on g.id = (e ->> 'gameId')::int
        where po.user_id = ${a.id}
      `);
      expect(rows).toHaveLength(30);
      expect(rows.filter((r) => r.status !== 'eligible')).toEqual([]);
    } finally {
      await db.execute(sql`update games set status = 'eligible'`);
    }
  });

  it('pack de combat : Édition Combat, cartes liées pour un compte récent, Combo ou mieux', async () => {
    const a = await player('Alice', false);
    await db.execute(sql`update users set combat_packs = 1 where id = ${a.id}`);
    const opened = await call(a.cookie, 'POST', '/packs/open', {
      packTypeId: combatTypeId,
      idempotencyKey: randomUUID(),
    });
    expect(opened.statusCode).toBe(200);
    expect(opened.json().cards).toBeUndefined();
    await call(a.cookie, 'POST', `/packs/openings/${opened.json().openingId}/reveal-all`);
    const { rows } = await db.execute<{ combat: boolean; is_bound: boolean; rarity: string }>(sql`
      select uc.combat, uc.is_bound, c.rarity from user_cards uc join cards c on c.id = uc.card_id
      where uc.user_id = ${a.id}
    `);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.combat && r.is_bound)).toBe(true);
    // Journal du tirage (audit A3) : emplacement garanti Combo ou mieux.
    const log = await db.execute<{ category: string; odds: Record<string, number>[] }>(
      sql`select category, odds from pack_draw_log where opening_id = ${opened.json().openingId}`,
    );
    expect(log.rows[0]!.category).toBe('combat');
    expect(log.rows[0]!.odds[4]!.starter ?? 0).toBe(0);
    expect(rows.some((r) => ['combo', 'boss', 'final', 'hof'].includes(r.rarity))).toBe(true);
    const codex = (await call(a.cookie, 'GET', '/collection?view=full')).json();
    expect(codex.cards.every((c: { copyEdition: string }) => c.copyEdition === 'combat')).toBe(
      true,
    );
    // Fiche : l'exemplaire est bien marqué Édition Combat (liste « Exemplaire »).
    const first = codex.cards[0] as { cardId: number };
    const detail = (await call(a.cookie, 'GET', `/cards/${first.cardId}`)).json();
    expect(detail.owned.every((o: { combat: boolean }) => o.combat)).toBe(true);
    // Classeur, filtre « Combat » : ces cartes-là ; « Normale » : aucune.
    await db.execute(sql`
      insert into user_cards (user_id, card_id, finish, is_bound, quantity)
      values (${a.id}, ${cardOf('starter', 9)}, 'normal', false, 1)
    `);
    const onlyCombat = (await call(a.cookie, 'GET', '/collection?finish=combat')).json();
    expect(onlyCombat.total).toBe(rows.length);
    const onlyNormal = (await call(a.cookie, 'GET', '/collection?finish=normal')).json();
    expect(onlyNormal.cards.map((c: { cardId: number }) => c.cardId)).toEqual([
      cardOf('starter', 9),
    ]);
    // Plus de pack : refusé.
    const again = await call(a.cookie, 'POST', '/packs/open', {
      packTypeId: combatTypeId,
      idempotencyKey: randomUUID(),
    });
    expect(again.json().error).toBe('no_combat_packs');
  });
});

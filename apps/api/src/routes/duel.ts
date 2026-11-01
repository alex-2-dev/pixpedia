import { checkAchievementsLater } from '../services/achievements';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import websocket from '@fastify/websocket';
import { z } from 'zod';
import { deckCards, decks, duels, users, type Db, type Settings } from '@pixpedia/db';
import {
  normalizePosition,
  TUTORIAL_CARDS,
  TUTORIAL_STEPS,
  type DuelState,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { applyLooks, loadCardViews } from '../cards';
import { ApiError, sendInvalid } from '../errors';
import {
  createDuel,
  deckEntries,
  duelCollection,
  duelHub,
  duelLeaderboard,
  duelView,
  forfeitDuel,
  joinRanked,
  leaveQueue,
  sideOf,
  submitChoice,
  tickDuels,
  touchDuel,
  validateDeck,
} from '../services/duel';
import {
  acceptChallenge,
  closeChallenge,
  createChallenge,
  listChallenges,
  recentOpponents,
  searchPlayers,
} from '../services/duel-challenges';
import { requireFlag } from './settings';

const deckBody = z
  .object({
    name: z.string().trim().min(1).max(40),
    cards: z
      .array(
        z
          .object({ cardId: z.number().int().positive(), count: z.number().int().min(1).max(4) })
          .strict(),
      )
      .max(40),
  })
  .strict();
const startBody = z
  .object({
    mode: z.enum(['bot', 'ranked', 'tutorial']),
    deckId: z.number().int().positive().optional(),
    /** Niveau du bot d'entraînement. */
    level: z.enum(['easy', 'normal', 'hard']).optional(),
  })
  .strict();
const challengeBody = z
  .object({ username: z.string().min(1).max(40), deckId: z.number().int().positive() })
  .strict();
const choiceBody = z
  .object({
    turn: z.number().int().positive(),
    play: z.number().int().positive().nullable().optional(),
    // Combat v2 (31/10) : trois postures et la relève ; « defense » (ancien écran) = parade.
    position: z.enum(['attack', 'parry', 'charge', 'defense']).transform(normalizePosition),
    retreat: z.boolean().optional(),
  })
  .strict();

/**
 * Duel (lot 4b, `FEATURE_DUEL`, spec §23). Les données passent par ces routes ; le WebSocket
 * (`/duels/:id/ws`) prévient seulement qu'un duel a changé, et note la présence du joueur.
 * `sweepMs` : balayage des tours arrivés à échéance (le serveur le lance, pas les tests).
 */
export const duelRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
  sweepMs?: number;
}> = async (app, { db, settings, now, sweepMs }) => {
  await app.register(websocket);
  const guard = [requireUser, requireFlag(settings, 'FEATURE_DUEL')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };

  // Abonnés de chaque duel (une connexion par onglet).
  const sockets = new Map<number, Set<{ send: (data: string) => void }>>();
  const notify = (duelId: number) => {
    for (const s of sockets.get(duelId) ?? []) s.send(JSON.stringify({ type: 'update', duelId }));
  };
  if (sweepMs) {
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      tickDuels(db, settings, now())
        .then((ids) => ids.forEach(notify))
        .catch((err: unknown) => app.log.error(err))
        .finally(() => (running = false));
    }, sweepMs);
    app.addHook('onClose', async () => clearInterval(timer));
  }

  app.get('/duel', { preHandler: guard }, async (req) => {
    // Succès « victoires en duel » : vérifiés en revenant sur l'écran Combat.
    checkAchievementsLater(db, settings, req.user!.id, now(), (e) => app.log.error(e));
    return duelHub(db, settings, req.user!.id, now());
  });

  /** Cartes de la collection classique, avec leur coût de duel et leur vue (constructeur). */
  app.get('/duel/cards', { preHandler: guard }, async (req) => {
    const cards = await duelCollection(db, settings, req.user!.id);
    const views = await applyLooks(
      db,
      req.user!.id,
      await loadCardViews(
        db,
        cards.map((c) => c.cardId),
      ),
    );
    return {
      cards: cards.map((c) => ({ ...c, view: { ...views.get(c.cardId)!, discovered: true } })),
    };
  });

  app.get('/duel/decks/:id', { preHandler: guard }, async (req, reply) => {
    try {
      const { deck, entries } = await deckEntries(
        db,
        req.user!.id,
        Number((req.params as { id: string }).id),
      );
      const eco = await settings.economy(null);
      const { issues } = await validateDeck(db, eco, req.user!.id, entries);
      return { id: deck.id, name: deck.name, cards: entries, issues };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Un deck est enregistré seulement s'il est réglementaire (15 cartes, budget, possédées). */
  const saveDeck = async (
    userId: number,
    body: z.infer<typeof deckBody>,
    deckId: number | null,
  ) => {
    const eco = await settings.economy(null);
    const { issues } = await validateDeck(db, eco, userId, body.cards);
    if (issues.length) throw new ApiError(409, 'deck_invalid', { issues });
    return db.transaction(async (tx) => {
      let id = deckId;
      if (id === null) {
        const [d] = await tx.insert(decks).values({ userId, name: body.name }).returning();
        id = d!.id;
      } else {
        const updated = await tx
          .update(decks)
          .set({ name: body.name, updatedAt: now() })
          .where(and(eq(decks.id, id), eq(decks.userId, userId)))
          .returning();
        if (!updated.length) throw new ApiError(404, 'deck_not_found');
        await tx.delete(deckCards).where(eq(deckCards.deckId, id));
      }
      await tx.insert(deckCards).values(body.cards.map((c) => ({ deckId: id!, ...c })));
      return id;
    });
  };

  app.post('/duel/decks', { preHandler: guard }, async (req, reply) => {
    const body = deckBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      return reply.code(201).send({ id: await saveDeck(req.user!.id, body.data, null) });
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.put('/duel/decks/:id', { preHandler: guard }, async (req, reply) => {
    const body = deckBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const id = Number((req.params as { id: string }).id);
      return { id: await saveDeck(req.user!.id, body.data, id) };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/duel/decks/:id', { preHandler: guard }, async (req, reply) => {
    await db
      .delete(decks)
      .where(
        and(
          eq(decks.id, Number((req.params as { id: string }).id)),
          eq(decks.userId, req.user!.id),
        ),
      );
    return reply.code(204).send();
  });

  /** Tutoriel : étape où le reprendre (le joueur peut le quitter et y revenir). */
  app.put('/duel/tutorial', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ step: z.number().int().min(0).max(TUTORIAL_STEPS.length) })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    await db
      .update(users)
      .set({ tutorialDuelStep: body.data.step })
      .where(eq(users.id, req.user!.id));
    return { step: body.data.step };
  });

  app.get('/duel/leaderboard', { preHandler: guard }, async (req) =>
    duelLeaderboard(db, settings, req.user!.id, now()),
  );

  /** Nouveau duel : contre un bot, tutoriel (repris s'il est en cours) ou classé (file). */
  app.post('/duels', { preHandler: guard }, async (req, reply) => {
    const body = startBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const userId = req.user!.id;
    try {
      const [active] = await db
        .select({ id: duels.id, mode: duels.mode })
        .from(duels)
        .where(
          and(
            eq(duels.status, 'active'),
            sql`(${duels.p0} = ${userId} or ${duels.p1} = ${userId})`,
          ),
        )
        .limit(1);
      if (active) {
        if (active.mode === body.data.mode) return { duelId: active.id };
        throw new ApiError(409, 'duel_in_progress', { duelId: active.id });
      }
      if (body.data.mode === 'tutorial') {
        const d = await createDuel(
          db,
          settings,
          { mode: 'tutorial', p0: userId, deckIds: [null, null] },
          now(),
        );
        return reply.code(201).send({ duelId: d.id });
      }
      if (!body.data.deckId) return reply.code(400).send({ error: 'deck_required' });
      if (body.data.mode === 'bot') {
        const d = await createDuel(
          db,
          settings,
          { mode: 'bot', p0: userId, deckIds: [body.data.deckId, null], bot: body.data.level },
          now(),
        );
        return reply.code(201).send({ duelId: d.id });
      }
      const r = await joinRanked(db, settings, userId, body.data.deckId, now());
      if (r.duelId) notify(r.duelId);
      return reply.code(r.duelId ? 201 : 202).send(r);
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Recherche de joueurs à défier (pseudo), et les derniers adversaires pour une revanche. */
  app.get('/duel/players', { preHandler: guard }, async (req, reply) => {
    const q = z.object({ q: z.string().max(40).default('') }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    return {
      players: await searchPlayers(db, settings, req.user!.id, q.data.q, now()),
      recent: await recentOpponents(db, req.user!.id),
    };
  });

  app.get('/duel/challenges', { preHandler: guard }, async (req) =>
    listChallenges(db, req.user!.id, now()),
  );

  app.post('/duel/challenges', { preHandler: guard }, async (req, reply) => {
    const body = challengeBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const c = await createChallenge(
        db,
        settings,
        req.user!.id,
        body.data.username,
        body.data.deckId,
        now(),
      );
      return reply.code(201).send(c);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/duel/challenges/:id/accept', { preHandler: guard }, async (req, reply) => {
    const body = z.object({ deckId: z.number().int().positive() }).strict().safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      return await acceptChallenge(
        db,
        settings,
        req.user!.id,
        Number((req.params as { id: string }).id),
        body.data.deckId,
        now(),
      );
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/duel/challenges/:id', { preHandler: guard }, async (req, reply) => {
    try {
      await closeChallenge(db, req.user!.id, Number((req.params as { id: string }).id), now());
      return reply.code(204).send();
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** File du classé : relancé toutes les 2 s par le client jusqu'à un adversaire (ou un bot). */
  app.get('/duels/queue', { preHandler: guard }, async (req, reply) => {
    const q = z.object({ deckId: z.coerce.number().int().positive() }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    try {
      const r = await joinRanked(db, settings, req.user!.id, q.data.deckId, now());
      if (r.duelId) notify(r.duelId);
      return r;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/duels/queue', { preHandler: guard }, async (req, reply) => {
    leaveQueue(req.user!.id);
    return reply.code(204).send();
  });

  const findDuel = async (id: number) => {
    const [duel] = await db.select().from(duels).where(eq(duels.id, id));
    if (!duel) throw new ApiError(404, 'duel_not_found');
    return duel;
  };

  /**
   * Partie vue par le joueur, avec les vues des seules cartes qu'il peut voir (sa main, son
   * deck, les deux cartes en jeu, celles révélées au dernier tour) : jamais la main adverse.
   */
  app.get('/duels/:id', { preHandler: guard }, async (req, reply) => {
    try {
      const duel = await findDuel(Number((req.params as { id: string }).id));
      const view = await duelView(
        db,
        duel,
        req.user!.id,
        (await settings.economy(null))['duel.rules'],
      );
      const side = sideOf(duel, req.user!.id)!;
      if (duel.status === 'active') await touchDuel(db, duel, side, now());
      const state = duel.state as DuelState;
      const mine = state.sides[side];
      const theirs = state.sides[side === 0 ? 1 : 0];
      const ids = new Set<number>([
        ...mine.hand.map((u) => u.card.cardId),
        ...mine.deck.map((u) => u.card.cardId),
        ...(mine.field ? [mine.field.unit.card.cardId] : []),
        ...(theirs.field ? [theirs.field.unit.card.cardId] : []),
        ...(view.last?.events ?? []).flatMap((e) => (e.type === 'pose' ? [e.cardId] : [])),
      ]);
      const real = [...ids].filter((i) => i > 0);
      const views = await loadCardViews(db, real);
      const cards: Record<string, unknown> = {};
      for (const id of real) cards[id] = { ...views.get(id), discovered: true };
      // Tutoriel : vrais jeux du catalogue (jaquette, année, plateforme), stats du scénario.
      const tuto = TUTORIAL_CARDS.filter((c) => ids.has(c.cardId));
      if (tuto.length) {
        const { rows } = await db.execute<{ id: number; game_id: number }>(sql`
          select id, game_id from cards
          where series_id = (select id from series order by id desc limit 1)
            and game_id = any(${sql.param(tuto.map((t) => t.gameId))}::int[])
        `);
        const realViews = await loadCardViews(
          db,
          rows.map((r) => r.id),
        );
        const byGame = new Map(rows.map((r) => [r.game_id, realViews.get(r.id)]));
        for (const t of tuto) {
          const real = byGame.get(t.gameId);
          cards[t.cardId] = {
            ...(real ?? {
              gameId: t.gameId,
              number: 0,
              seriesCode: 'TUTO',
              year: null,
              platform: null,
              coverUrl: null,
            }),
            cardId: t.cardId,
            name: t.name,
            family: t.family,
            rarity: t.rarity,
            cost: t.cost,
            atk: t.atk,
            def: t.def,
            hp: t.hp,
            spd: t.spd,
            discovered: true,
          };
        }
      }
      return { ...view, cards, tutorialSteps: duel.mode === 'tutorial' ? TUTORIAL_STEPS : null };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/duels/:id/choice', { preHandler: guard }, async (req, reply) => {
    const body = choiceBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const id = Number((req.params as { id: string }).id);
    try {
      const r = await submitChoice(
        db,
        settings,
        id,
        req.user!.id,
        {
          play: body.data.play ?? null,
          position: body.data.position,
          ...(body.data.retreat ? { retreat: true } : {}),
        },
        now(),
        body.data.turn,
      );
      notify(id);
      return r;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/duels/:id/forfeit', { preHandler: guard }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    try {
      await forfeitDuel(db, settings, id, req.user!.id, now());
      notify(id);
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Canal temps réel d'un duel : « update » à chaque changement ; un message = présence. */
  app.get('/duels/:id/ws', { websocket: true, preHandler: guard }, async (socket, req) => {
    const id = Number((req.params as { id: string }).id);
    const [duel] = await db.select().from(duels).where(eq(duels.id, id));
    const side = duel ? sideOf(duel, req.user!.id) : null;
    if (!duel || side === null) {
      socket.close(4404, 'duel_not_found');
      return;
    }
    const set = sockets.get(id) ?? new Set();
    set.add(socket);
    sockets.set(id, set);
    socket.on('message', () => void touchDuel(db, duel, side, now()).catch(() => undefined));
    socket.on('close', () => {
      set.delete(socket);
      if (!set.size) sockets.delete(id);
    });
  });
};

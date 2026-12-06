import { checkAchievementsLater } from '../services/achievements';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { trades, type Db, type Settings } from '@pixpedia/db';
import { eq } from 'drizzle-orm';
import { profileVisibility } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { SESSION_COOKIE } from '../auth/sessions';
import { ApiError, sendInvalid } from '../errors';
import { findUser, isBlocked, profileSettings, relationOf } from '../services/community';
import { acceptTrade, closeTrade, createTrade, listTrades, tradeableOf } from '../services/trades';
import { tradeBoard } from '../services/trade-board';
import { requireFlag } from './settings';

const idParams = z.object({ id: z.coerce.number().int().positive() });
const copyIds = z.array(z.number().int().positive()).min(1).max(10);

/** Échanges carte contre carte (lot 6, `FEATURE_TRADES`, §5.8). */
export const tradeRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_TRADES')];
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };

  /** Bourse : cherchées contre proposées, correspondances par joueur (`FEATURE_TRADE_BOARD`). */
  app.get(
    '/trades/board',
    { preHandler: [...guard, requireFlag(settings, 'FEATURE_TRADE_BOARD')] },
    async (req) => tradeBoard(db, req.user!.id),
  );

  app.get('/trades', { preHandler: guard }, async (req) =>
    listTrades(db, settings, req.user!.id, now()),
  );

  /** Mes doublons échangeables. */
  app.get('/trades/tradeable', { preHandler: guard }, async (req) => ({
    cards: await tradeableOf(db, req.user!.id, req.user!.id),
  }));

  /** Doublons échangeables d'un autre joueur (son profil doit m'être ouvert). */
  app.get('/trades/tradeable/:username', { preHandler: guard }, async (req, reply) => {
    const p = z.object({ username: z.string().min(1).max(40) }).safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    const owner = await findUser(db, p.data.username);
    const viewer = req.user!.id;
    if (!owner || owner.id === viewer || (await isBlocked(db, viewer, owner.id))) {
      return reply.code(404).send({ error: 'player_not_found' });
    }
    const relation = await relationOf(db, viewer, owner.id);
    const prof = await profileSettings(db, owner.id);
    if (profileVisibility(prof.privacy, relation) !== 'full') {
      return reply.code(404).send({ error: 'player_not_found' });
    }
    return {
      username: owner.username,
      cards: await tradeableOf(db, owner.id, owner.id, req.user!.id),
    };
  });

  app.post(
    '/trades',
    { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const parsed = z
        .object({ to: z.string().min(1).max(40), give: copyIds, take: copyIds })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) return sendInvalid(reply, parsed.error);
      try {
        return reply
          .code(201)
          .send(await createTrade(db, settings, req.user!.id, parsed.data, now()));
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  app.post('/trades/:id/accept', { preHandler: guard }, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    // Deuxième appel d'une confirmation renforcée : jeton reçu au premier, pseudo retapé.
    const b = z
      .object({ confirm: z.string().max(200), username: z.string().max(40) })
      .partial()
      .strict()
      .safeParse(req.body ?? {});
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      const res = await acceptTrade(db, settings, req.user!.id, p.data.id, now(), {
        session: req.cookies[SESSION_COOKIE]!,
        token: b.data.confirm,
        username: b.data.username,
      });
      // Succès « échanges » des deux côtés.
      const [t] = await db
        .select({ from: trades.fromUser })
        .from(trades)
        .where(eq(trades.id, p.data.id));
      for (const id of [req.user!.id, t?.from])
        if (id) checkAchievementsLater(db, settings, id, now(), (e) => app.log.error(e));
      return res;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/trades/:id/close', { preHandler: guard }, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    try {
      await closeTrade(db, req.user!.id, p.data.id, now());
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });
};

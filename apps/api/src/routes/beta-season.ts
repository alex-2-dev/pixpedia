import { and, desc, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { seasons, type Db } from '@pixpedia/db';
import { deployEnv } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { sendInvalid } from '../errors';
import { betaSeasonOptions, chosenBetaSeason, setBetaSeason } from '../services/beta-season';

const body = z.object({ seasonId: z.number().int().positive().nullable() }).strict();

/**
 * Sélecteur de saison de la bêta séparée (13/12) : saison en cours du jeu (par défaut) ou copie de
 * test d'une saison ouverte en bêta. N'existe que sur la bêta (404 sur le jeu).
 */
export const betaSeasonRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const onBeta = async (_req: unknown, reply: FastifyReply) => {
    if (deployEnv(process.env) !== 'beta') return reply.code(404).send({ error: 'not_found' });
  };

  app.get('/beta/season', { preHandler: [onBeta, requireUser] }, async () => {
    const [game] = await db
      .select({ code: seasons.code, name: seasons.name })
      .from(seasons)
      .where(
        and(
          isNull(seasons.betaOfId),
          inArray(seasons.status, ['scheduled', 'active', 'transition']),
        ),
      )
      .orderBy(desc(seasons.startsAt))
      .limit(1);
    const chosen = await chosenBetaSeason(db);
    return {
      game: game ?? null,
      options: await betaSeasonOptions(db),
      chosenId: chosen?.id ?? null,
    };
  });

  app.put('/beta/season', { preHandler: [onBeta, requireUser] }, async (req, reply) => {
    const b = body.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    if (!(await setBetaSeason(db, req.user!.id, b.data.seasonId)))
      return reply.code(404).send({ error: 'season_not_found' });
    return { ok: true };
  });
};

import { sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Db } from '@pixpedia/db';
import { SESSION_COOKIE, findSessionUser, type SessionUser } from './sessions';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

/** Lit le cookie de session et remplit `request.user`. */
export const authPlugin = fp<{ db: Db }>(async (app, { db }) => {
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    req.user = token ? await findSessionUser(db, token) : null;
    // Dernière activité (chef de clan inactif) : une écriture par heure au plus.
    if (req.user) {
      await db.execute(sql`
        update users set last_active_at = now()
        where id = ${req.user.id} and (last_active_at is null or last_active_at < now() - interval '1 hour')
      `);
    }
  });
});

/** preHandler des routes réservées aux joueurs connectés. */
export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  if (!req.user) return reply.code(401).send({ error: 'unauthenticated' });
}

/** preHandler du back-office : admins seulement (rôle donné par `pnpm worker:admin`). */
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!req.user) return reply.code(401).send({ error: 'unauthenticated' });
  if (req.user.role !== 'admin') return reply.code(403).send({ error: 'forbidden' });
}

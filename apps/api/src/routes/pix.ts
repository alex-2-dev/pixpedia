import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { specialKey } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { sendInvalid } from '../errors';

/**
 * Fêtes de Pix (25/10) : sets complétés (fil d'activité) et passe fini (succès « Passe
 * complet ») depuis le curseur. Premier appel : rien d'ancien, seulement le curseur.
 */
export const pixRoutes: FastifyPluginAsync<{ db: Db; now: () => Date }> = async (
  app,
  { db, now },
) => {
  app.get('/pix/celebrations', { preHandler: requireUser }, async (req, reply) => {
    const q = z
      .object({ since: z.string().datetime({ offset: true }).optional() })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const cursor = now().toISOString();
    if (!q.data.since) return { items: [], cursor };
    const userId = req.user!.id;
    const { rows } = await db.execute<{ kind: 'set' | 'pass'; name: string }>(sql`
      select 'set' as kind, payload->>'name' as name, created_at as at from activity
      where user_id = ${userId} and kind = 'set_complete'
        and created_at > ${q.data.since}::timestamptz and created_at <= ${cursor}::timestamptz
      union all
      select 'pass', '', achieved_at from user_achievements
      where user_id = ${userId} and metric = ${specialKey('season_pass')}
        and achieved_at > ${q.data.since}::timestamptz and achieved_at <= ${cursor}::timestamptz
      order by 3 limit 5
    `);
    return { items: rows.map((r) => ({ kind: r.kind, name: r.name })), cursor };
  });
};

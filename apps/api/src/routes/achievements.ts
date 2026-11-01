import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { sendInvalid } from '../errors';
import type { Db, Settings } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { achievementsOf } from '../services/achievements';
import { requireFlag } from './settings';

/** Succès (lot 6, `FEATURE_TRADES`, §5.8). */
export const achievementRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  app.get(
    '/achievements',
    { preHandler: [requireUser, requireFlag(settings, 'FEATURE_TRADES')] },
    async (req) => achievementsOf(db, settings, req.user!.id, now()),
  );

  /**
   * Succès débloqués et packs de saison reçus (passe, Pixels ; retour #10) depuis le curseur
   * (toast du jeu, retours D2), 5 au plus, et le curseur suivant (horloge du jeu, celle des
   * notifications). Sans garde de lot : un succès n'est noté que si son lot est ouvert.
   */
  app.get('/achievements/recent', { preHandler: [requireUser] }, async (req, reply) => {
    const q = z
      .object({ since: z.string().datetime({ offset: true }).optional() })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    // Premier appel : les deux dernières minutes (un succès débloqué juste avant d'arriver).
    const since = q.data.since ?? new Date(now().getTime() - 120_000).toISOString();
    const { rows } = await db.execute<{
      kind: 'achievement' | 'season_packs';
      payload: {
        label?: string;
        shards?: number;
        amount?: number;
        source?: string;
        classic?: boolean;
      };
      created_at: Date;
    }>(sql`
        select kind, payload, created_at from notifications
        where user_id = ${req.user!.id} and kind in ('achievement', 'season_packs')
          and created_at > ${since}::timestamptz
        order by created_at limit 5
      `);
    return {
      items: rows.map((r) =>
        r.kind === 'season_packs'
          ? {
              kind: r.kind,
              label: `+${r.payload.amount ?? 1} pack${(r.payload.amount ?? 1) > 1 ? 's' : ''} ${r.payload.classic ? 'classique' : 'de saison'}`,
              shards: 0,
              source: r.payload.source === 'pixels' ? 'pixels' : 'pass',
            }
          : { kind: r.kind, label: r.payload.label ?? 'Succès', shards: r.payload.shards ?? 0 },
      ),
      cursor: rows.length ? new Date(rows.at(-1)!.created_at).toISOString() : since,
    };
  });
};

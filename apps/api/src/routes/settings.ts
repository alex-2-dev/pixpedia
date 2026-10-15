import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  economyConfig,
  featureFlags,
  jobRuns,
  moderationLog,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  ECONOMY_KEYS,
  FEATURE_FLAGS,
  FEATURE_FLAG_KEYS,
  isFeatureFlag,
  resolveEconomy,
  type FeatureFlag,
} from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';

/**
 * preHandler d'une route d'un lot : 404 tant que son drapeau est coupé, comme si la route
 * n'existait pas. Les admins y ont accès quand même, pour tester avant d'ouvrir aux joueurs.
 */
export function requireFlag(settings: Settings, flag: FeatureFlag) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.user?.role === 'admin') return;
    if (!(await settings.flags())[flag]) {
      return reply.code(404).send({ error: 'feature_disabled' });
    }
  };
}

const flagBody = z.object({ enabled: z.boolean() }).strict();
const seasonQuery = z.object({ season: z.coerce.number().int().positive().optional() });

/** Feature flags (public en lecture, admins pour les changer) et réglages d'économie. */
export const settingsRoutes: FastifyPluginAsync<{ db: Db; settings: Settings }> = async (
  app,
  { db, settings },
) => {
  /** Drapeaux du jeu, pour que le front affiche ou masque les écrans des lots. */
  app.get('/flags', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return { flags: await settings.flags() };
  });

  app.get('/admin/flags', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        key: featureFlags.key,
        enabled: featureFlags.enabled,
        updatedAt: featureFlags.updatedAt,
        updatedBy: users.username,
      })
      .from(featureFlags)
      .leftJoin(users, eq(users.id, featureFlags.updatedBy));
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return {
      flags: FEATURE_FLAG_KEYS.map((key) => ({
        key,
        label: FEATURE_FLAGS[key],
        enabled: byKey.get(key)?.enabled ?? false,
        updatedAt: byKey.get(key)?.updatedAt ?? null,
        updatedBy: byKey.get(key)?.updatedBy ?? null,
      })),
    };
  });

  app.put('/admin/flags/:key', { preHandler: requireAdmin }, async (req, reply) => {
    const { key } = req.params as { key: string };
    if (!isFeatureFlag(key)) return reply.code(404).send({ error: 'unknown_flag' });
    const body = flagBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const adminId = req.user!.id;
    await db.transaction(async (tx) => {
      await tx
        .insert(featureFlags)
        .values({ key, enabled: body.data.enabled, updatedBy: adminId })
        .onConflictDoUpdate({
          target: featureFlags.key,
          set: { enabled: body.data.enabled, updatedBy: adminId, updatedAt: sql`now()` },
        });
      await tx.insert(moderationLog).values({
        adminId,
        action: 'flag',
        details: { key, enabled: body.data.enabled },
      });
    });
    // Effet immédiat dans ce processus ; le worker le voit à l'expiration de son cache (5 s).
    settings.invalidate();
    return { key, enabled: body.data.enabled };
  });

  /** Réglages effectifs (globaux ou d'une saison), avec la source de chaque valeur. */
  app.get('/admin/economy', { preHandler: requireAdmin }, async (req, reply) => {
    const q = seasonQuery.safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const rows = await db
      .select({
        key: economyConfig.key,
        value: economyConfig.value,
        seasonId: economyConfig.seasonId,
      })
      .from(economyConfig)
      .orderBy(desc(economyConfig.updatedAt));
    const { config, sources } = resolveEconomy(rows, q.data.season ?? null);
    return {
      seasonId: q.data.season ?? null,
      entries: ECONOMY_KEYS.map((key) => ({ key, value: config[key], source: sources[key] })),
    };
  });

  /** Dernières exécutions du planificateur (sync IGDB, puis saisons et événements). */
  app.get('/admin/jobs', { preHandler: requireAdmin }, async () => {
    const runs = await db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(30);
    return { runs };
  });
};

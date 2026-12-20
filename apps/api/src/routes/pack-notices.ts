import { and, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { discordAccounts, discordLinks, pushSubscriptions } from '@pixpedia/db';
import { isPushEndpoint } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { sendInvalid } from '../errors';
import {
  markPackNoticesShown,
  packNoticeView,
  type PackNoticeDeps,
} from '../services/pack-notices';
import { pushToUser, type PushGateway } from '../services/push';
import { requireFlag } from './settings';

const base64url = z.string().regex(/^[A-Za-z0-9_-]+=*$/);
const subscriptionSchema = z
  .object({
    endpoint: z.string().max(1000).refine(isPushEndpoint, 'Adresse inconnue'),
    p256dh: base64url.min(80).max(100),
    auth: base64url.min(16).max(40),
  })
  .strict();
const endpointSchema = z.object({ endpoint: z.string().max(1000) }).strict();
const shownSchema = z.object({ keys: z.array(z.string().max(120)).min(1).max(20) }).strict();

/** Appareils gardés par joueur (les plus récents). */
const MAX_DEVICES = 10;

/** Alertes de packs (20/12) : pop-up du jeu et notifications du téléphone. */
export const packNoticeRoutes: FastifyPluginAsync<
  PackNoticeDeps & { push: PushGateway | null }
> = async (app, { push, ...deps }) => {
  const { db, settings } = deps;
  const guard = [requireUser, requireFlag(settings, 'FEATURE_PACK_ALERTS')];
  const limited = {
    preHandler: guard,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  };

  app.get('/me/pack-notices', { preHandler: requireUser }, async (req) =>
    packNoticeView(deps, req.user!.id),
  );

  app.post('/me/pack-notices/shown', { preHandler: guard }, async (req, reply) => {
    const body = shownSchema.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    await markPackNoticesShown(deps, req.user!.id, body.data.keys);
    return { ok: true };
  });

  /** Réglages : clé publique (`null` = coupé) et message privé Discord (`null` = pas lié). */
  app.get('/me/push', { preHandler: guard }, async (req) => {
    const [discord] = await db
      .select({ on: discordAccounts.dmSeasonReminder })
      .from(discordLinks)
      .innerJoin(discordAccounts, eq(discordAccounts.discordId, discordLinks.discordId))
      .where(eq(discordLinks.userId, req.user!.id));
    return { publicKey: push?.publicKey ?? null, discord: discord?.on ?? null };
  });

  app.put('/me/push', limited, async (req, reply) => {
    if (!push) return reply.code(404).send({ error: 'push_unavailable' });
    const body = subscriptionSchema.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const userId = req.user!.id;
    const { endpoint, p256dh, auth } = body.data;
    await db
      .insert(pushSubscriptions)
      .values({ userId, endpoint, p256dh, auth })
      // Même appareil, autre compte : il suit le compte connecté.
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh, auth } });
    const old = await db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(desc(pushSubscriptions.id))
      .offset(MAX_DEVICES);
    if (old.length)
      await db.delete(pushSubscriptions).where(
        inArray(
          pushSubscriptions.id,
          old.map((o) => o.id),
        ),
      );
    return { ok: true };
  });

  // Retirer un appareil reste possible lot fermé.
  app.delete('/me/push', { preHandler: requireUser }, async (req, reply) => {
    const body = endpointSchema.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, req.user!.id),
          eq(pushSubscriptions.endpoint, body.data.endpoint),
        ),
      );
    return { ok: true };
  });

  /** Notification d'essai, sur l'appareil qui la demande. */
  app.post(
    '/me/push/test',
    { preHandler: guard, config: { rateLimit: { max: 3, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!push) return reply.code(404).send({ error: 'push_unavailable' });
      const body = endpointSchema.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      const targets = await db
        .select()
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, req.user!.id),
            eq(pushSubscriptions.endpoint, body.data.endpoint),
          ),
        );
      const sent = await pushToUser(db, push, targets, {
        title: 'Notifications activées !',
        body: 'Tu seras prévenu ici quand un pack t’attend.',
        path: '/',
      });
      return sent ? { ok: true } : reply.code(502).send({ error: 'push_failed' });
    },
  );
};

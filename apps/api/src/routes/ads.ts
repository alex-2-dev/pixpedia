import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { users, type Db, type Settings } from '@pixpedia/db';
import { AD_PLACES, AD_REWARD_KINDS, GOOGLE_TEST_AD_UNITS, isMinorForAds } from '@pixpedia/shared';
import { z } from 'zod';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { claimRewarded, rewardedStatus, startRewarded } from '../services/ad-rewards';
import { setBirthMonth } from '../services/payments';
import { featureFor, isAdmin } from '../services/feature-access';
import { isSubscriber } from '../services/subscription';

/** Identifiants Google (chantier C1), lus dans l'environnement. */
export interface AdsEnv {
  /** Code réseau Ad Manager (`/12345678/…`). Absent : unités de test pour les aperçus admin. */
  network: string | null;
  /** Numéro d'éditeur (`pub-…`) : CMP Google et `ads.txt`. */
  publisherId: string | null;
  /** CMP utilisée (`google`), ou aucune : sans CMP, aucune pub (jamais de pub par défaut). */
  cmp: 'google' | null;
  production: boolean;
}

export function adsEnvFrom(env: Record<string, string | undefined> = process.env): AdsEnv {
  const network = env.ADS_GPT_NETWORK?.match(/^\d{4,12}$/) ? env.ADS_GPT_NETWORK : null;
  const publisherId = env.ADS_PUBLISHER_ID?.match(/^pub-\d{10,20}$/) ? env.ADS_PUBLISHER_ID : null;
  return {
    network,
    publisherId,
    cmp: env.ADS_CMP === 'google' && publisherId ? 'google' : null,
    production: env.NODE_ENV === 'production',
  };
}

/**
 * Publicités (chantier C1) : configuration lue par le front. Le serveur ne donne qu'un booléen
 * « mineur » (âge inconnu = mineur), jamais la date de naissance. Sans identifiants en
 * production, seuls les admins ont accès à l'aperçu avec les unités de test.
 */
export const adsRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
  env: AdsEnv;
}> = async (app, { db, settings, now, env }) => {
  app.get('/ads/config', async (req) => {
    const userId = req.user?.id ?? null;
    const flagOn = await featureFor(db, settings, userId, 'FEATURE_ADS');
    const rewardedOn = await featureFor(db, settings, userId, 'FEATURE_REWARDED_ADS');
    let birthMonth: string | null = null;
    if (userId) {
      const [u] = await db
        .select({ birthMonth: sql<string | null>`to_char(${users.birthMonth}, 'YYYY-MM')` })
        .from(users)
        .where(eq(users.id, userId));
      birthMonth = u?.birthMonth ?? null;
    }
    // Sans code réseau Google, seuls les admins ont l'aperçu avec les unités de test.
    const preview = !env.network && userId !== null && (await isAdmin(db, userId));
    const configured = !!env.network || !env.production || preview;
    const units = env.network
      ? {
          banner: (unit: string) => `/${env.network}/pixpedia_${unit}`,
          rewarded: `/${env.network}/pixpedia_rewarded`,
        }
      : {
          banner: () => GOOGLE_TEST_AD_UNITS.banner,
          rewarded: GOOGLE_TEST_AD_UNITS.rewarded,
        };
    return {
      enabled: flagOn && configured,
      rewarded: flagOn && rewardedOn && configured && !!userId,
      testUnits: !env.network,
      preview,
      cmp: env.cmp,
      publisherId: env.publisherId,
      minor: isMinorForAds(birthMonth, now()),
      // Abonnés Pixpedia+ (12/12) : aucune pub (ni bannière ni pub récompensée).
      adsFree: await isSubscriber(db, userId, now()),
      units: {
        ...Object.fromEntries(
          Object.entries(AD_PLACES).map(([place, spec]) => [place, units.banner(spec.unit)]),
        ),
        rewarded: units.rewarded,
      },
    };
  });

  // Pub récompensée (chantier C1.4) : jeton avant la pub, récompense après.
  const rewardConfigured = async (userId: number) =>
    !!env.network || !env.production || (await isAdmin(db, userId));
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
    throw err;
  };
  app.post(
    '/ads/reward/start',
    { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = z
        .object({ kind: z.enum(AD_REWARD_KINDS).default('pack') })
        .strict()
        .safeParse(req.body ?? {});
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await startRewarded(
          db,
          settings,
          req.user!.id,
          now(),
          await rewardConfigured(req.user!.id),
          body.data.kind,
        );
      } catch (err) {
        return fail(reply, err);
      }
    },
  );
  app.get('/ads/reward/status', { preHandler: requireUser }, async (req) =>
    rewardedStatus(db, settings, req.user!.id, now()),
  );
  app.post(
    '/ads/reward/claim',
    { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = z
        .object({ token: z.string().min(20).max(80) })
        .strict()
        .safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await claimRewarded(
          db,
          settings,
          req.user!.id,
          body.data.token,
          now(),
          await rewardConfigured(req.user!.id),
        );
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /**
   * Mois de naissance (réglages) : déclaré une seule fois, comme avant un premier achat
   * d'Octets. Sans lui, le joueur est traité comme mineur pour la publicité.
   */
  app.get('/me/birth-month', { preHandler: requireUser }, async (req) => {
    const [u] = await db
      .select({ set: sql<boolean>`${users.birthMonth} is not null` })
      .from(users)
      .where(eq(users.id, req.user!.id));
    return { set: !!u?.set };
  });
  app.post(
    '/me/birth-month',
    { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = z
        .object({ birthMonth: z.string().regex(/^\d{4}-\d{2}$/) })
        .strict()
        .safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        return await setBirthMonth(db, req.user!.id, body.data.birthMonth, now());
      } catch (err) {
        return fail(reply, err);
      }
    },
  );

  /** ads.txt (vendeurs autorisés) : seulement quand le numéro d'éditeur est configuré. */
  app.get('/ads.txt', async (_req, reply) => {
    if (!env.publisherId) return reply.code(404).send('');
    return reply
      .type('text/plain; charset=utf-8')
      .send(`google.com, ${env.publisherId}, DIRECT, f08c47fec0942fa0\n`);
  });
};

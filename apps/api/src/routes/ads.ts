import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { users, type Db, type Settings } from '@pixpedia/db';
import { GOOGLE_TEST_AD_UNITS, isMinorForAds } from '@pixpedia/shared';
import { featureFor } from '../services/feature-access';

/** Identifiants Google (chantier C1), lus dans l'environnement. */
export interface AdsEnv {
  /** Code réseau Ad Manager (`/12345678/…`). Absent : blocs de test de Google, en dev seulement. */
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
 * production, `enabled` est faux : rien ne se charge.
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
    const configured = !!env.network || !env.production;
    const units = env.network
      ? {
          banner: (place: string) => `/${env.network}/pixpedia_${place}`,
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
      cmp: env.cmp,
      publisherId: env.publisherId,
      minor: isMinorForAds(birthMonth, now()),
      // Abonnés (chantier C2) : aucune pub. Faux tant que l'abonnement n'existe pas.
      adsFree: false,
      units: {
        home: units.banner('home'),
        codex: units.banner('codex'),
        duel_end: units.banner('duel_end'),
        leaderboard: units.banner('leaderboard'),
        rewarded: units.rewarded,
      },
    };
  });
};

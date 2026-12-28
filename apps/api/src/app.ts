import { translationRoutes } from './routes/translations';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { sql } from 'drizzle-orm';
import { createSettings, type Db, type Settings } from '@pixpedia/db';
import { PACK_MAX, PACK_REGEN_MINUTES } from '@pixpedia/shared';
import { authPlugin } from './auth/plugin';
import { csrfPlugin } from './auth/csrf';
import { clientIp } from './client-ip';
import { authRoutes } from './routes/auth';
import { gamesRoutes } from './routes/games';
import { playerRoutes } from './routes/player';
import { catalogueRoutes } from './routes/catalogue';
import { betaRoutes } from './routes/beta';
import { betaSeasonRoutes } from './routes/beta-season';
import { betaSeasonPlugin } from './services/beta-season';
import { moderationRoutes } from './routes/moderation';
import { shopRoutes } from './routes/shop';
import { setsRoutes } from './routes/sets';
import { dropsRoutes } from './routes/drops';
import { settingsRoutes } from './routes/settings';
import { economyRoutes } from './routes/economy';
import { seasonRoutes } from './routes/season';
import { adminSeasonRoutes } from './routes/admin-seasons';
import { clanRoutes } from './routes/clans';
import { tradeRoutes } from './routes/trades';
import { giftRoutes } from './routes/gifts';
import { marketRoutes } from './routes/market';
import { adminEventRoutes } from './routes/admin-events';
import { eventRoutes } from './routes/events';
import { adminGuardPlugin } from './auth/admin';
import { adminAuthRoutes } from './routes/admin-auth';
import { adminCatalogueRoutes } from './routes/admin-catalogue';
import { adminDiscordRoutes } from './routes/admin-discord';
import { adminEconomyRoutes } from './routes/admin-economy';
import { adminHomeRoutes } from './routes/admin-home';
import { adminPlayerRoutes } from './routes/admin-players';
import { adminGiftRoutes } from './routes/admin-gifts';
import { adminSiteRoutes } from './routes/admin-site';
import { preregistrationRoutes } from './routes/preregistration';
import { adminLinksRoutes } from './routes/admin-links';
import {
  internalConfigFromEnv,
  internalDiscordRoutes,
  type InternalConfig,
} from './routes/internal-discord';
import { linkedAccountsRoutes } from './routes/linked-accounts';
import { discordStatusRoutes } from './routes/discord-status';
import { referralRoutes } from './routes/referral';
import { achievementRoutes } from './routes/achievements';
import { questRoutes } from './routes/quests';
import { helpRoutes } from './routes/help';
import { adminHelpRoutes } from './routes/admin-help';
import { pixRoutes } from './routes/pix';
import { pixMeRoutes } from './routes/me-pix';
import { dropsStreamRoutes } from './routes/drops-stream';
import { oauthRoutes } from './routes/oauth';
import { botControlFromEnv, type BotControlConfig } from './services/bot-control';
import { fakeOAuth, oauthCredentialsFromEnv, type OAuthConfig } from './services/oauth';
import { communityRoutes } from './routes/community';
import { duelRoutes } from './routes/duel';
import { stockRoutes } from './routes/stock';
import { packNoticeRoutes } from './routes/pack-notices';
import { pushFromEnv, type PushGateway } from './services/push';
import type { PackConfig } from './services/open-pack';
import { createMailer, type Mailer } from './services/mailer';
import { createStripeGateway, testCardsAnyCountry, type StripeGateway } from './services/stripe';
import { paymentRoutes } from './routes/payments';
import { adminPaymentsRoutes } from './routes/admin-payments';
import { adsEnvFrom, adsRoutes, type AdsEnv } from './routes/ads';
import { ApiError } from './errors';
import type { RequestStats } from './internal-metrics';
import {
  clientErrorRoutes,
  createHubReporter,
  sanitizeError,
  type HubReporter,
} from './hub-errors';

export interface AppDeps {
  /** Compteurs du tableau de bord Alex² (F28b) : statut, durée, joueur connecté de chaque réponse. */
  requestStats?: RequestStats;
  /** Erreurs vers le tableau de bord Alex² (F27). Défaut : HUB_ERRORS_SECRET de l'environnement. */
  hubErrors?: HubReporter;
  db: Db;
  corsOrigins?: string[];
  /**
   * Protection CSRF (origine + jeton, `auth/csrf.ts`). Toujours active en production ; ailleurs,
   * `PIXPEDIA_CSRF=off` la coupe (posé pour les tests d'intégration, qui la testent à part).
   */
  csrf?: boolean;
  /** false seulement en dev HTTP hors localhost. */
  cookieSecure?: boolean;
  /** Chemin du cookie de session (`/` par défaut). */
  cookiePath?: string;
  /** Désactivé dans les tests. */
  rateLimit?: boolean;
  pack?: PackConfig;
  randomInt?: (max: number) => number;
  now?: () => Date;
  /** `invite` : inscription sur code d'invitation (bêta fermée). `open` par défaut. */
  registrationMode?: 'open' | 'invite';
  /** Balayage des tours de duel arrivés à échéance (ms) ; absent dans les tests. */
  duelSweepMs?: number;
  /** Feature flags et réglages d'économie (lus en base avec un cache court par défaut). */
  settings?: Settings;
  /** Envoi d'emails (SMTP, ou logs en dev). */
  mailer?: Mailer;
  /** Adresse publique du jeu, pour les liens des emails. */
  publicUrl?: string;
  /** Lecture des nouveaux drops pour le bandeau en direct (ms, défaut 3 s). */
  dropsPollMs?: number;
  /** Identifiants OAuth Discord et Twitch (tests : `fetch` simulé). Défaut : l'environnement. */
  oauth?: Pick<OAuthConfig, 'credentials' | 'fetch'>;
  /** API de contrôle du bot (dashboard admin). Défaut : l'environnement (`BOT_CONTROL_URL`). */
  botControl?: BotControlConfig;
  /** API interne du bot Discord (jeton, adresses autorisées, rendu). Défaut : l'environnement. */
  internal?: InternalConfig;
  /** Passerelle Stripe (chantier B) ; `null` = paiements coupés. Défaut : l'environnement. */
  stripe?: StripeGateway | null;
  /** Mode test Stripe : pays de la carte non contrôlé. Défaut : l'environnement (`testCardsAnyCountry`). */
  stripeTestCardsAnyCountry?: boolean;
  /** Identifiants des publicités (chantier C1). Défaut : l'environnement. */
  ads?: AdsEnv;
  /** Notifications du téléphone ; `null` = coupées. Défaut : l'environnement (`VAPID_*`). */
  push?: PushGateway | null;
}

export async function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);
  const hubErrors = deps.hubErrors ?? createHubReporter();
  if (deps.requestStats) {
    const stats = deps.requestStats;
    app.addHook('onResponse', async (req, reply) => {
      stats.record(
        reply.statusCode,
        reply.elapsedTime,
        (req as { user?: { id?: number } | null }).user?.id ?? null,
      );
    });
  }
  // Erreurs (05/12) : une erreur inattendue est journalisée, jamais décrite au client (le message
  // par défaut contenait la requête SQL et ses paramètres). Une ApiError non interceptée garde son
  // code ; les erreurs 4xx de Fastify (validation, corps trop gros…) passent telles quelles.
  app.setErrorHandler(function (error, req, reply) {
    if (error instanceof ApiError) return reply.code(error.status).send({ error: error.code });
    const status = (error as { statusCode?: number }).statusCode;
    if ((error as { validation?: unknown }).validation || (status && status < 500))
      return reply.send(error);
    req.log.error({ err: error }, 'erreur interne');
    // Route déclarée (`/cards/:id`), pas l'adresse réelle : aucun identifiant de joueur ne part.
    hubErrors({ source: 'serveur', ...sanitizeError(error), page: req.routeOptions?.url ?? null });
    return reply.code(500).send({ error: 'internal_error' });
  });
  const settings = deps.settings ?? createSettings(deps.db);
  const push = deps.push === undefined ? pushFromEnv(process.env) : deps.push;
  await app.register(cors, { origin: deps.corsOrigins ?? false, credentials: true });
  await app.register(cookie);
  // Un formulaire HTML peut envoyer du text/plain sans contrôle CORS : l'API n'en lit jamais.
  app.removeContentTypeParser('text/plain');
  await app.register(csrfPlugin, {
    enabled:
      deps.csrf ?? (process.env.NODE_ENV === 'production' || process.env.PIXPEDIA_CSRF !== 'off'),
    origins: [
      ...(deps.corsOrigins ?? []),
      deps.publicUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:5186',
    ],
  });
  // Liste des routes (test : toute route /admin/* a une permission et refuse sans session).
  const routeList: { method: string; url: string }[] = [];
  app.decorate('routeList', routeList);
  app.addHook('onRoute', (r) => {
    for (const m of [r.method].flat()) routeList.push({ method: m, url: r.url });
  });
  // Sans le plugin (tests), les limites déclarées par les routes sont simplement ignorées.
  if (deps.rateLimit !== false) {
    await app.register(rateLimit, { global: false, enableDraftSpec: true, keyGenerator: clientIp });
  }
  await app.register(authPlugin, { db: deps.db });
  // Bêta séparée : saison choisie par le testeur, lue par `currentSeason` (rien sur le jeu).
  await app.register(betaSeasonPlugin);
  // Dashboard admin : session à part, double authentification, droits par rôle, journal.
  await app.register(adminGuardPlugin, { db: deps.db, now: deps.now ?? (() => new Date()) });

  app.get('/health', async (_req, reply) => {
    try {
      await deps.db.execute(sql`select 1`);
      return { status: 'ok', db: 'ok' };
    } catch (err) {
      app.log.error(err, 'healthcheck: base injoignable');
      return reply.code(503).send({ status: 'degraded', db: 'down' });
    }
  });

  await app.register(clientErrorRoutes, { report: hubErrors });
  await app.register(gamesRoutes(deps.db));
  await app.register(authRoutes, {
    db: deps.db,
    cookieSecure: deps.cookieSecure ?? true,
    cookiePath: deps.cookiePath ?? '/',
    registrationMode: deps.registrationMode ?? 'open',
    settings,
    mailer: deps.mailer ?? createMailer(process.env, (m) => app.log.warn(m)),
    publicUrl: deps.publicUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:5186',
    now: deps.now,
  });
  await app.register(preregistrationRoutes, {
    db: deps.db,
    settings,
    mailer: deps.mailer ?? createMailer(process.env, (m) => app.log.warn(m)),
    publicUrl: deps.publicUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:5186',
    now: deps.now ?? (() => new Date()),
  });
  await app.register(oauthRoutes, {
    db: deps.db,
    settings,
    oauth: {
      publicUrl: deps.publicUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:5186',
      credentials: deps.oauth?.credentials ?? oauthCredentialsFromEnv(process.env),
      fetch: deps.oauth?.fetch,
      // OAuth simulé pour les tests de bout en bout (dev seulement).
      ...(deps.oauth ? {} : (fakeOAuth(process.env) ?? {})),
    },
    cookieSecure: deps.cookieSecure ?? true,
    cookiePath: deps.cookiePath ?? '/',
    now: deps.now ?? (() => new Date()),
  });
  await app.register(setsRoutes, { db: deps.db, settings, now: deps.now });
  await app.register(catalogueRoutes, { db: deps.db, randomInt: deps.randomInt });
  await app.register(moderationRoutes, { db: deps.db });
  await app.register(betaSeasonRoutes, { db: deps.db });
  await app.register(betaRoutes, {
    db: deps.db,
    cookiePath: deps.cookiePath ?? '/',
    now: deps.now,
  });
  await app.register(shopRoutes, { db: deps.db, now: deps.now, settings });
  await app.register(dropsRoutes, { db: deps.db });
  await app.register(settingsRoutes, { db: deps.db, settings });
  await app.register(economyRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(seasonRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adminSeasonRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(stockRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(packNoticeRoutes, {
    db: deps.db,
    settings,
    pack: deps.pack ?? { max: PACK_MAX, regenMs: PACK_REGEN_MINUTES * 60_000 },
    now: deps.now ?? (() => new Date()),
    push,
  });
  await app.register(duelRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
    sweepMs: deps.duelSweepMs,
  });
  await app.register(dropsStreamRoutes, { db: deps.db, settings, pollMs: deps.dropsPollMs });
  await app.register(achievementRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(questRoutes, { db: deps.db, settings, now: deps.now ?? (() => new Date()) });
  await app.register(helpRoutes, { db: deps.db });
  await app.register(adminHelpRoutes, { db: deps.db });
  await app.register(pixRoutes, { db: deps.db, now: deps.now ?? (() => new Date()) });
  await app.register(pixMeRoutes, { db: deps.db, now: deps.now ?? (() => new Date()) });
  await app.register(adminEventRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(translationRoutes, { db: deps.db });
  await app.register(internalDiscordRoutes, {
    db: deps.db,
    settings,
    internal: deps.internal ?? internalConfigFromEnv(process.env),
    pack: deps.pack ?? { max: PACK_MAX, regenMs: PACK_REGEN_MINUTES * 60_000 },
    now: deps.now ?? (() => new Date()),
    push,
  });
  await app.register(adminAuthRoutes, {
    db: deps.db,
    cookieSecure: deps.cookieSecure ?? true,
    cookiePath: deps.cookiePath ?? '/',
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adminHomeRoutes, { db: deps.db, now: deps.now ?? (() => new Date()) });
  await app.register(adminGiftRoutes, { db: deps.db, now: deps.now ?? (() => new Date()) });
  await app.register(adminPlayerRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adminCatalogueRoutes, { db: deps.db, now: deps.now ?? (() => new Date()) });
  await app.register(adminSiteRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adminEconomyRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adminDiscordRoutes, {
    db: deps.db,
    bot: deps.botControl ?? botControlFromEnv(process.env),
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adminLinksRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(linkedAccountsRoutes, {
    db: deps.db,
    settings,
    cookieSecure: deps.cookieSecure ?? true,
    cookiePath: deps.cookiePath ?? '/',
    now: deps.now ?? (() => new Date()),
  });
  await app.register(discordStatusRoutes, {
    db: deps.db,
    bot: deps.botControl ?? botControlFromEnv(process.env),
    now: deps.now ?? (() => new Date()),
  });
  await app.register(referralRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(eventRoutes, { db: deps.db, settings, now: deps.now ?? (() => new Date()) });
  await app.register(marketRoutes, { db: deps.db, settings, now: deps.now ?? (() => new Date()) });
  await app.register(tradeRoutes, { db: deps.db, settings, now: deps.now ?? (() => new Date()) });
  await app.register(giftRoutes, { db: deps.db, settings, now: deps.now ?? (() => new Date()) });
  await app.register(clanRoutes, { db: deps.db, settings, now: deps.now ?? (() => new Date()) });
  await app.register(communityRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(adsRoutes, {
    db: deps.db,
    settings,
    now: deps.now ?? (() => new Date()),
    env: deps.ads ?? adsEnvFrom(process.env),
  });
  // Passerelle Stripe (chantier B) : une seule pour le jeu et le dashboard.
  const stripeGateway = deps.stripe !== undefined ? deps.stripe : createStripeGateway(process.env);
  await app.register(adminPaymentsRoutes, {
    db: deps.db,
    gateway: stripeGateway,
    now: deps.now ?? (() => new Date()),
  });
  await app.register(paymentRoutes, {
    db: deps.db,
    settings,
    gateway: stripeGateway,
    mailer: deps.mailer ?? createMailer(process.env, (m) => app.log.warn(m)),
    publicUrl: deps.publicUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:5186',
    now: deps.now ?? (() => new Date()),
    termsConsent: process.env.STRIPE_TOS_CONSENT === '1',
    // Mode test seulement : jamais actif avec une clé de production (sk_live_ / rk_live_).
    testCardsAnyCountry: deps.stripeTestCardsAnyCountry ?? testCardsAnyCountry(process.env),
  });
  await app.register(playerRoutes, {
    db: deps.db,
    settings,
    pack: deps.pack ?? { max: PACK_MAX, regenMs: PACK_REGEN_MINUTES * 60_000 },
    randomInt: deps.randomInt,
    now: deps.now,
  });
  return app;
}

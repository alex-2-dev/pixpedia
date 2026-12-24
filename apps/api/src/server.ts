import { createDb } from '@pixpedia/db';
import { betaEnvProblems, createGameClock, deployEnv, parseTimeScale } from '@pixpedia/shared';
import { buildApp } from './app';
import { seedHelpArticles } from './services/help';
import { seedPixItems } from './services/pix';
import { seedShopOffers } from './services/octets-shop';
import { createHubReporter, sanitizeError } from './hub-errors';
import { buildMetricsServer, createRequestStats } from './internal-metrics';

const port = Number(process.env.API_PORT ?? 3014);
const corsOrigins = (process.env.CORS_ORIGIN ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

// Bêta séparée : refus de démarrer si la configuration peut toucher l'extérieur ou la session du jeu.
const problems = betaEnvProblems(process.env);
if (problems.length)
  throw new Error(`[api] Configuration de la bêta refusée :\n- ${problems.join('\n- ')}`);
if (deployEnv(process.env) === 'beta') console.warn('[api] Environnement : BÊTA');

const { db, pool } = createDb();
// Heure du jeu : temps réel en production, accéléré en dev avec SEASON_TIME_SCALE.
const timeScale = parseTimeScale(process.env);
if (timeScale.scale > 1) {
  console.warn(
    `[api] Temps accéléré ×${timeScale.scale} depuis ${new Date(timeScale.originMs).toISOString()}`,
  );
}
// F28b : compteurs en mémoire (5xx, p95, joueurs connectés), lus par le tableau de bord Alex².
const requestStats = createRequestStats();
const app = await buildApp(
  {
    db,
    requestStats,
    corsOrigins,
    cookieSecure: process.env.COOKIE_SECURE !== 'false',
    cookiePath: process.env.COOKIE_PATH ?? '/',
    now: createGameClock(timeScale),
    registrationMode: process.env.REGISTRATION_MODE === 'invite' ? 'invite' : 'open',
    // Duels : tours résolus à leur échéance (choix par défaut), chaque seconde.
    duelSweepMs: 1000,
    pack: {
      max: Number(process.env.PACK_MAX ?? 10),
      regenMs: Number(process.env.PACK_REGEN_MINUTES ?? 5) * 60_000,
    },
  },
  { logger: true, trustProxy: true },
);

// Fiches d'aide de Pix : celles de docs/aide absentes de la base (jamais d'écrasement).
await seedHelpArticles(db, new URL('../../../docs/aide', import.meta.url).pathname).then(
  (n) => n && app.log.info(`[aide] ${n} fiche(s) ajoutée(s)`),
  (err) => app.log.error(err, '[aide] amorçage impossible'),
);

// Tenues de Pix livrées par le code (jamais d'écrasement de celles du dashboard).
await seedPixItems(db).then(
  (n) => n && app.log.info(`[pix] ${n} tenue(s) ajoutée(s)`),
  (err) => app.log.error(err, '[pix] amorçage impossible'),
);
// Boutique d'Octets : offres de départ absentes de la base (jamais d'écrasement, après Pix).
await seedShopOffers(db).then(
  (n) => n && app.log.info(`[octets] ${n} offre(s) ajoutée(s)`),
  (err) => app.log.error(err, '[octets] amorçage impossible'),
);

// F28b : GET /internal/metrics sur un écouteur À PART (jamais derrière NGINX), seulement si
// INTERNAL_METRICS_TOKEN est défini. Port non publié : joignable par le réseau alex2-hub-pixpedia-link.
const metricsToken = process.env.INTERNAL_METRICS_TOKEN ?? '';
const metricsServer = metricsToken.length >= 32 ? buildMetricsServer({ db, stats: requestStats, token: metricsToken }) : null;
if (metricsServer) {
  await metricsServer
    .listen({ host: process.env.INTERNAL_METRICS_HOST ?? '0.0.0.0', port: Number(process.env.INTERNAL_METRICS_PORT ?? 3015) })
    .then(() => app.log.info('[métriques] écouteur interne démarré'))
    .catch((err) => app.log.error(err, '[métriques] écouteur interne indisponible'));
}

const shutdown = async () => {
  await metricsServer?.close();
  await app.close();
  await pool.end();
  process.exit(0);
};
// F27 : promesse rejetée non traitée → tableau de bord Alex² (si HUB_ERRORS_SECRET est défini).
const reportToHub = createHubReporter();
process.on('unhandledRejection', (reason) => {
  console.error('Promesse rejetée non traitée :', reason);
  reportToHub({ source: 'serveur', ...sanitizeError(reason) });
});
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: '0.0.0.0', port });

import { createDb } from '@pixpedia/db';
import { createGameClock, parseTimeScale } from '@pixpedia/shared';
import { buildApp } from './app';

const port = Number(process.env.API_PORT ?? 3014);
const corsOrigins = (process.env.CORS_ORIGIN ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const { db, pool } = createDb();
// Heure du jeu : temps réel en production, accéléré en dev avec SEASON_TIME_SCALE.
const timeScale = parseTimeScale(process.env);
if (timeScale.scale > 1) {
  console.warn(
    `[api] Temps accéléré ×${timeScale.scale} depuis ${new Date(timeScale.originMs).toISOString()}`,
  );
}
const app = await buildApp(
  {
    db,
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

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: '0.0.0.0', port });

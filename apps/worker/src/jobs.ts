import { hasIgdbCredentials } from './config';
import type { IgdbClient } from './igdb/client';
import { runImport } from './import';
import { popularityIsStale, refreshPopularity } from './popularity';
import type { Job } from './scheduler';
import {
  computeRecentStats,
  purgePreregistrations,
  purgeHelpQueries,
  deliverBotWebhooks,
  enqueueMatchSoon,
  pruneBotData,
  grantClanMonth,
  runEventLifecycle,
  runReferrals,
  translateGames,
} from '@pixpedia/db';
import { parisDayKey } from '@pixpedia/shared';
import { runAdminRequests } from './admin-requests';
import { announceDrops } from './discord-drops';
import { runPackNotices } from './pack-notices';
import { runSeasonLifecycle } from './season-lifecycle';

/**
 * Jobs du planificateur. Chaque lot ajoute les siens ici (changement de saison, packs de
 * saison, événements…), jamais une deuxième boucle.
 */
export function buildJobs(opts: { makeIgdb: () => IgdbClient; seriesCode: string }): Job[] {
  return [
    {
      name: 'igdb-sync',
      description:
        'Synchronisation incrémentale du catalogue IGDB (popularité chaque semaine), puis recalcul de la série',
      clock: 'real',
      // Décalée entre dev et prod pour ne jamais dépasser 4 requêtes/s à deux (UTC).
      schedule: { kind: 'dailyUtc', hour: Number(process.env.WORKER_SYNC_HOUR ?? 4) },
      // Jamais rattrapée en dehors de son heure : dev et prod se partagent le débit IGDB.
      maxLateMinutes: 60,
      async run({ db, dryRun, log }) {
        if (!hasIgdbCredentials()) {
          log('[jobs] igdb-sync : identifiants Twitch absents, ignoré.');
          return 'skipped';
        }
        if (dryRun) return { dryRun: true, message: 'Aucun appel à IGDB à sec.' };
        const igdb = opts.makeIgdb();
        // Popularité une fois par semaine, dans le même créneau que la sync : dev et prod ne
        // dépassent jamais le débit IGDB à eux deux.
        const popularity = (await popularityIsStale(db))
          ? await refreshPopularity(db, igdb, log)
          : null;
        await runImport(db, igdb, { kind: 'incremental', seriesCode: opts.seriesCode, log });
        return popularity ? { popularity } : undefined;
      },
    },
    {
      name: 'season-lifecycle',
      description:
        'Saisons : début, fin des packs (classement), fin ou prolongation, alerte J−3, annonces',
      clock: 'game',
      schedule: { kind: 'every', minutes: 15 },
      async run({ db, settings, now, dryRun, log }) {
        return runSeasonLifecycle(db, settings, now, { dryRun, log });
      },
    },
    {
      name: 'discord-drops',
      description: 'Annonce des Hall of Fame dans #drops (DISCORD_DROPS_WEBHOOK)',
      clock: 'real',
      schedule: { kind: 'every', minutes: 2 },
      async run({ db, dryRun }) {
        return announceDrops(db, process.env, { dryRun });
      },
    },
    {
      name: 'event-lifecycle',
      description: 'Événements : ouverture, fermeture, récompenses de fin, annonces Discord',
      clock: 'game',
      schedule: { kind: 'every', minutes: 5 },
      async run({ db, now, dryRun, log }) {
        return runEventLifecycle(db, now, { dryRun, log });
      },
    },
    {
      name: 'referrals',
      description:
        'Parrainage : validation des filleuls, packs des parrains (1 par semaine), paliers, cartes de bienvenue libérées',
      clock: 'game',
      schedule: { kind: 'dailyParis', hour: 4, minute: 15 },
      async run({ db, settings, now, dryRun }) {
        return runReferrals(db, settings, now, { dryRun });
      },
    },
    {
      name: 'translate',
      description:
        'Descriptions en français : nouvelles cartes et descriptions changées (LibreTranslate)',
      clock: 'real',
      schedule: { kind: 'dailyParis', hour: 3, minute: 0 },
      // Jamais rattrapé hors de son heure (un déploiement ne lance pas une traduction en journée).
      maxLateMinutes: 60,
      async run({ db, dryRun, log }) {
        // Toutes les nuits : cartes de la série, puis le reste du catalogue, un lot à la fois.
        const cards = await translateGames(db, {
          url: process.env.LIBRETRANSLATE_URL,
          scope: 'tradable',
          limit: 3000,
          dryRun,
          log,
        });
        const all = await translateGames(db, {
          url: process.env.LIBRETRANSLATE_URL,
          scope: 'all',
          limit: cards.games >= 3000 ? 0 : 5000,
          dryRun,
          log,
        });
        return { cards, all };
      },
    },
    {
      name: 'daily-stats',
      description: 'Indicateurs de pilotage (§26.12) des 3 derniers jours, pour le dashboard',
      clock: 'game',
      schedule: { kind: 'dailyParis', hour: 5, minute: 20 },
      async run({ db, settings, now, dryRun }) {
        if (dryRun) return { dryRun: true };
        return computeRecentStats(db, settings, now, 3);
      },
    },
    {
      name: 'preregistration-purge',
      description:
        'Pré-inscriptions : non confirmées après 30 jours, sans compte 6 mois après l’ouverture (RGPD)',
      clock: 'real',
      schedule: { kind: 'dailyParis', hour: 4, minute: 50 },
      async run({ db, settings, now, dryRun }) {
        return purgePreregistrations(db, settings, now, dryRun);
      },
    },
    {
      name: 'help-purge',
      description: 'Demande à Pix : questions posées effacées après 30 jours',
      clock: 'real',
      schedule: { kind: 'dailyParis', hour: 4, minute: 55 },
      async run({ db, now, dryRun }) {
        return purgeHelpQueries(db, now, dryRun);
      },
    },
    {
      name: 'admin-requests',
      description: 'Dashboard admin : imports, simulations et jobs demandés (un à la fois)',
      clock: 'real',
      schedule: { kind: 'every', minutes: 1 },
      async run({ db, dryRun, log }) {
        return runAdminRequests(db, { dryRun, log });
      },
    },
    {
      name: 'bot-webhooks',
      description:
        'Bot Discord : rappels de match (30 min avant), puis envoi des webhooks signés (DISCORD_BOT_WEBHOOK_URL)',
      clock: 'real',
      schedule: { kind: 'every', minutes: 1 },
      async run({ db, now, dryRun }) {
        if (!dryRun) await pruneBotData(db, now);
        const matchSoon = dryRun ? 0 : await enqueueMatchSoon(db, now);
        const delivery = await deliverBotWebhooks(db, {
          url: process.env.DISCORD_BOT_WEBHOOK_URL,
          secret: process.env.DISCORD_BOT_WEBHOOK_SECRET,
          now,
          dryRun,
        });
        return { matchSoon, delivery };
      },
    },
    {
      name: 'pack-notices',
      description:
        'Alertes de packs (stock plein, saison, VIP, événement) : téléphone et message privé Discord',
      clock: 'real',
      schedule: { kind: 'every', minutes: 10 },
      async run({ dryRun }) {
        return dryRun ? 'skipped' : runPackNotices(process.env);
      },
    },
    {
      name: 'clan-month',
      description: 'Clans : cosmétiques du classement du mois écoulé (le 1er du mois)',
      clock: 'game',
      schedule: { kind: 'dailyParis', hour: 0, minute: 30 },
      async run({ db, settings, now, dryRun }) {
        // Idempotent (une référence de cosmétique par mois) : relancer le 1er ne double rien.
        if (!parisDayKey(now).endsWith('-01')) return 'skipped';
        return grantClanMonth(db, settings, now, dryRun);
      },
    },
  ];
}

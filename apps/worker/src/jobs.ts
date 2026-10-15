import { hasIgdbCredentials } from './config';
import type { IgdbClient } from './igdb/client';
import { runImport } from './import';
import type { Job } from './scheduler';

/**
 * Jobs du planificateur. Chaque lot ajoute les siens ici (changement de saison, packs de
 * saison, événements…), jamais une deuxième boucle.
 */
export function buildJobs(opts: { makeIgdb: () => IgdbClient; seriesCode: string }): Job[] {
  return [
    {
      name: 'igdb-sync',
      description: 'Synchronisation incrémentale du catalogue IGDB, puis recalcul de la série',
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
        await runImport(db, opts.makeIgdb(), {
          kind: 'incremental',
          seriesCode: opts.seriesCode,
          log,
        });
      },
    },
  ];
}

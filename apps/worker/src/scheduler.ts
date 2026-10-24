import { writeFile } from 'node:fs/promises';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { createSettings, jobRuns, type Db, type Settings } from '@pixpedia/db';
import { fromParis, gameTime, parisParts, parseTimeScale, type TimeScale } from '@pixpedia/shared';

/**
 * Planificateur unique (spec §18.10, §26.13) : une boucle qui, à chaque tick, lance les jobs
 * dus. Sync IGDB aujourd'hui ; changement de saison, packs, événements avec les lots suivants.
 * Chaque exécution est notée dans `job_runs` (dernier passage, journal du back-office) et un
 * index unique empêche deux exécutions simultanées du même job.
 */

export type Schedule =
  /** Chaque jour à `hour`:00 UTC (sync IGDB, décalée entre dev et prod). */
  | { kind: 'dailyUtc'; hour: number }
  /** Chaque jour à `hour`:`minute`, heure de Paris (minuit des packs de saison, 23 h…). */
  | { kind: 'dailyParis'; hour: number; minute?: number }
  /** Toutes les `minutes` (bascule de saison, ouverture des événements…). */
  | { kind: 'every'; minutes: number };

export interface JobContext {
  db: Db;
  settings: Settings;
  /** Heure du job : réelle, ou heure du jeu (accélérée en dev) selon `clock`. */
  now: Date;
  dryRun: boolean;
  log: (m: string) => void;
}

export interface Job {
  name: string;
  description: string;
  /** `game` : suit `SEASON_TIME_SCALE` ; `real` : toujours le temps réel (IGDB). */
  clock: 'real' | 'game';
  schedule: Schedule;
  /**
   * Retard maximal (minutes) : une échéance manquée de plus (worker arrêté, premier démarrage)
   * est notée « sautée » au lieu d'être rattrapée. Sans valeur, toujours rattrapée.
   */
  maxLateMinutes?: number;
  /** Renvoie un résumé gardé dans `job_runs.details`, ou `skipped` pour ne rien noter d'utile. */
  run(ctx: JobContext): Promise<Record<string, unknown> | 'skipped' | void>;
}

/** Dernière échéance du planning à `now` (ou juste avant). */
export function lastOccurrence(schedule: Schedule, now: Date): Date {
  switch (schedule.kind) {
    case 'every': {
      const step = schedule.minutes * 60_000;
      return new Date(Math.floor(now.getTime() / step) * step);
    }
    case 'dailyUtc': {
      const t = new Date(now);
      t.setUTCHours(schedule.hour, 0, 0, 0);
      if (t > now) t.setUTCDate(t.getUTCDate() - 1);
      return t;
    }
    case 'dailyParis': {
      const p = parisParts(now);
      const today = fromParis(p.year, p.month, p.day, schedule.hour, schedule.minute ?? 0);
      if (today <= now) return today;
      const y = new Date(Date.UTC(p.year, p.month - 1, p.day - 1));
      return fromParis(
        y.getUTCFullYear(),
        y.getUTCMonth() + 1,
        y.getUTCDate(),
        schedule.hour,
        schedule.minute ?? 0,
      );
    }
  }
}

/** Le job est dû si sa dernière échéance n'a pas encore été traitée. */
export function isDue(schedule: Schedule, lastScheduledFor: Date | null, now: Date): Date | null {
  const occurrence = lastOccurrence(schedule, now);
  if (lastScheduledFor && lastScheduledFor.getTime() >= occurrence.getTime()) return null;
  return occurrence;
}

/** Une exécution plus vieille que ça est considérée comme interrompue (redémarrage du worker). */
const STALE_MS = 6 * 3600_000;

export interface SchedulerOptions {
  db: Db;
  jobs: readonly Job[];
  log: (m: string) => void;
  settings?: Settings;
  timeScale?: TimeScale;
  realNow?: () => Date;
  /** Alerte aux admins quand un job échoue (une fois par série d'échecs, pas à chaque passage). */
  onFailure?: (job: string, message: string) => Promise<void>;
}

export function createScheduler(opts: SchedulerOptions) {
  const { db, jobs, log } = opts;
  const settings = opts.settings ?? createSettings(db);
  const timeScale = opts.timeScale ?? parseTimeScale(process.env);
  const realNow = opts.realNow ?? (() => new Date());
  const gameNow = () => gameTime(realNow().getTime(), timeScale);
  const nowFor = (job: Job) => (job.clock === 'game' ? gameNow() : realNow());

  async function lastScheduledFor(name: string): Promise<Date | null> {
    const [row] = await db
      .select({ at: jobRuns.scheduledFor })
      .from(jobRuns)
      .where(and(eq(jobRuns.job, name), eq(jobRuns.dryRun, false)))
      .orderBy(desc(jobRuns.scheduledFor))
      .limit(1);
    return row?.at ?? null;
  }

  /** Lance un job maintenant (tick ou commande manuelle). `false` s'il tourne déjà. */
  async function runJob(job: Job, scheduledFor: Date, dryRun = false): Promise<boolean> {
    const inserted = await db
      .insert(jobRuns)
      .values({ job: job.name, scheduledFor, dryRun })
      .onConflictDoNothing()
      .returning({ id: jobRuns.id });
    const id = inserted[0]?.id;
    if (id === undefined) {
      log(`[jobs] ${job.name} tourne déjà : ignoré.`);
      return false;
    }
    const prefix = dryRun ? `[jobs] ${job.name} (à sec)` : `[jobs] ${job.name}`;
    log(`${prefix} : lancé.`);
    try {
      const result = await job.run({ db, settings, now: nowFor(job), dryRun, log });
      await db
        .update(jobRuns)
        .set({
          status: result === 'skipped' ? 'skipped' : 'ok',
          finishedAt: sql`now()`,
          details: result && result !== 'skipped' ? result : null,
        })
        .where(eq(jobRuns.id, id));
      log(`${prefix} : terminé.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db
        .update(jobRuns)
        .set({ status: 'error', finishedAt: sql`now()`, error: message.slice(0, 2000) })
        .where(eq(jobRuns.id, id));
      console.error(`${prefix} : échec.`, err);
      if (!dryRun && opts.onFailure) {
        // Seulement au premier échec : un job qui reste en panne n'alerte pas chaque minute.
        const [prev] = await db
          .select({ status: jobRuns.status })
          .from(jobRuns)
          .where(and(eq(jobRuns.job, job.name), lt(jobRuns.id, id), eq(jobRuns.dryRun, false)))
          .orderBy(desc(jobRuns.id))
          .limit(1);
        if (prev?.status !== 'error') {
          await opts
            .onFailure(job.name, message)
            .catch((e: unknown) => console.error('[jobs] Alerte impossible :', e));
        }
      }
    }
    return true;
  }

  /** Marque comme interrompues les exécutions restées « en cours » après un arrêt brutal. */
  async function recoverStale(): Promise<number> {
    const stale = await db
      .update(jobRuns)
      .set({ status: 'error', finishedAt: sql`now()`, error: 'interrompu (redémarrage)' })
      .where(
        and(
          eq(jobRuns.status, 'running'),
          lt(jobRuns.startedAt, new Date(realNow().getTime() - STALE_MS)),
        ),
      )
      .returning({ id: jobRuns.id });
    return stale.length;
  }

  /** Un passage : chaque job dû est lancé, l'un après l'autre. */
  async function tick(): Promise<string[]> {
    const ran: string[] = [];
    for (const job of jobs) {
      const now = nowFor(job);
      const due = isDue(job.schedule, await lastScheduledFor(job.name), now);
      if (!due) continue;
      if (
        job.maxLateMinutes !== undefined &&
        now.getTime() - due.getTime() > job.maxLateMinutes * 60_000
      ) {
        await db.insert(jobRuns).values({
          job: job.name,
          scheduledFor: due,
          status: 'skipped',
          finishedAt: now,
          details: { reason: 'échéance manquée, attente de la suivante' },
        });
        log(`[jobs] ${job.name} : échéance manquée, attente de la suivante.`);
        continue;
      }
      if (await runJob(job, due)) ran.push(job.name);
    }
    return ran;
  }

  async function status() {
    const names = jobs.map((j) => j.name);
    const rows = names.length
      ? await db
          .selectDistinctOn([jobRuns.job])
          .from(jobRuns)
          .where(inArray(jobRuns.job, names))
          .orderBy(jobRuns.job, desc(jobRuns.startedAt))
      : [];
    const last = new Map(rows.map((r) => [r.job, r]));
    return jobs.map((j) => ({ job: j, last: last.get(j.name) ?? null }));
  }

  return { tick, runJob, recoverStale, status, nowFor, timeScale };
}

/** Boucle infinie du worker (`cli schedule`). */
export async function runSchedulerLoop(
  opts: SchedulerOptions & { tickMs?: number },
): Promise<never> {
  const scheduler = createScheduler(opts);
  const tickMs = opts.tickMs ?? Number(process.env.SCHEDULER_TICK_MS ?? 60_000);
  const { scale } = scheduler.timeScale;
  opts.log(
    `[jobs] Planificateur : ${opts.jobs.map((j) => j.name).join(', ')} ; un passage toutes les ${Math.round(tickMs / 1000)} s${scale > 1 ? `, temps accéléré ×${scale}` : ''}.`,
  );
  const stale = await scheduler.recoverStale();
  if (stale) opts.log(`[jobs] ${stale} exécution(s) interrompue(s) marquée(s) en erreur.`);
  for (;;) {
    try {
      await scheduler.tick();
      // Témoin de vie pour la santé du conteneur (passage réussi, donc base joignable).
      await writeFile(
        process.env.WORKER_HEARTBEAT ?? '/tmp/worker-heartbeat',
        new Date().toISOString(),
      ).catch(() => undefined);
    } catch (err) {
      console.error('[jobs] Passage en échec :', err);
    }
    await new Promise((r) => setTimeout(r, tickMs));
  }
}

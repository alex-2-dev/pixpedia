import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, jobRuns, type Db } from '@pixpedia/db';
import { createScheduler, type Job } from './scheduler';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Planificateur (intégration, TEST_DATABASE_URL)', () => {
  let db: Db;
  let end: () => Promise<void>;
  let real = new Date('2026-10-15T05:00:00Z');
  const realNow = () => real;
  const quiet = () => undefined;

  beforeAll(async () => {
    const created = createDb(url);
    db = created.db;
    end = () => created.pool.end();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)),
    });
  });

  afterAll(async () => {
    await end?.();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate job_runs restart identity`);
    real = new Date('2026-10-15T05:00:00Z');
  });

  function counter(schedule: Job['schedule'], clock: Job['clock'] = 'real') {
    const calls: { now: Date; dryRun: boolean }[] = [];
    const job: Job = {
      name: 'test',
      description: 'Test',
      clock,
      schedule,
      async run({ now, dryRun }) {
        calls.push({ now, dryRun });
        return { n: calls.length };
      },
    };
    return { job, calls };
  }

  it('lance un job dû une seule fois par échéance', async () => {
    const { job, calls } = counter({ kind: 'dailyUtc', hour: 4 });
    const scheduler = createScheduler({ db, jobs: [job], log: quiet, realNow });
    expect(await scheduler.tick()).toEqual(['test']);
    expect(await scheduler.tick()).toEqual([]);
    real = new Date('2026-10-16T04:00:00Z');
    expect(await scheduler.tick()).toEqual(['test']);
    expect(calls).toHaveLength(2);
    const rows = await db.select().from(jobRuns).orderBy(jobRuns.id);
    expect(rows.map((r) => [r.status, r.details])).toEqual([
      ['ok', { n: 1 }],
      ['ok', { n: 2 }],
    ]);
  });

  it('ne lance pas deux fois le même job en parallèle', async () => {
    const { job } = counter({ kind: 'every', minutes: 1 });
    await db
      .insert(jobRuns)
      .values({ job: 'test', scheduledFor: new Date('2026-10-15T04:59:00Z') });
    const scheduler = createScheduler({ db, jobs: [job], log: quiet, realNow });
    expect(await scheduler.tick()).toEqual([]);
  });

  it('note l’erreur et réessaie à l’échéance suivante seulement', async () => {
    const job: Job = {
      name: 'test',
      description: 'Test',
      clock: 'real',
      schedule: { kind: 'dailyUtc', hour: 4 },
      async run() {
        throw new Error('panne');
      },
    };
    const scheduler = createScheduler({ db, jobs: [job], log: quiet, realNow });
    const errors = console.error;
    console.error = quiet;
    try {
      expect(await scheduler.tick()).toEqual(['test']);
      expect(await scheduler.tick()).toEqual([]);
    } finally {
      console.error = errors;
    }
    const [row] = await db.select().from(jobRuns);
    expect(row).toMatchObject({ status: 'error', error: 'panne' });
  });

  it('alerte les admins au premier échec seulement, puis après un retour à la normale', async () => {
    let fail = true;
    const job: Job = {
      name: 'fragile',
      description: 'Test',
      clock: 'real',
      schedule: { kind: 'every', minutes: 1 },
      async run() {
        if (fail) throw new Error('panne');
        return undefined;
      },
    };
    const alerts: string[] = [];
    const scheduler = createScheduler({
      db,
      jobs: [job],
      log: quiet,
      realNow,
      onFailure: async (name, message) => void alerts.push(`${name}: ${message}`),
    });
    const errors = console.error;
    console.error = quiet;
    try {
      await scheduler.runJob(job, real);
      await scheduler.runJob(job, new Date(real.getTime() + 60_000));
      expect(alerts).toEqual(['fragile: panne']);
      fail = false;
      await scheduler.runJob(job, new Date(real.getTime() + 120_000));
      fail = true;
      await scheduler.runJob(job, new Date(real.getTime() + 180_000));
      expect(alerts).toEqual(['fragile: panne', 'fragile: panne']);
    } finally {
      console.error = errors;
    }
  });

  it('un passage à sec ne compte pas comme exécution', async () => {
    const { job, calls } = counter({ kind: 'dailyUtc', hour: 4 });
    const scheduler = createScheduler({ db, jobs: [job], log: quiet, realNow });
    await scheduler.runJob(job, scheduler.nowFor(job), true);
    expect(calls[0]!.dryRun).toBe(true);
    expect(await scheduler.tick()).toEqual(['test']);
  });

  it('suit le temps accéléré pour les jobs du jeu, pas pour les jobs réels', async () => {
    const timeScale = { scale: 60, originMs: Date.parse('2026-10-15T04:00:00Z') };
    // Une heure réelle après l'origine = 60 heures de jeu.
    const game = counter({ kind: 'dailyParis', hour: 0 }, 'game');
    const scheduler = createScheduler({ db, jobs: [game.job], log: quiet, realNow, timeScale });
    await scheduler.tick();
    expect(game.calls[0]!.now.toISOString()).toBe('2026-10-17T16:00:00.000Z');
    expect(scheduler.nowFor({ ...game.job, clock: 'real' }).toISOString()).toBe(real.toISOString());
  });

  it('saute une échéance trop ancienne au lieu de la rattraper', async () => {
    const { job, calls } = counter({ kind: 'dailyUtc', hour: 4 });
    job.maxLateMinutes = 30;
    const scheduler = createScheduler({ db, jobs: [job], log: quiet, realNow });
    // 5 h : l'échéance de 4 h a une heure de retard.
    expect(await scheduler.tick()).toEqual([]);
    expect(calls).toHaveLength(0);
    real = new Date('2026-10-16T04:10:00Z');
    expect(await scheduler.tick()).toEqual(['test']);
    const rows = await db.select().from(jobRuns).orderBy(jobRuns.id);
    expect(rows.map((r) => r.status)).toEqual(['skipped', 'ok']);
  });

  it('marque les exécutions interrompues', async () => {
    await db.insert(jobRuns).values({
      job: 'test',
      scheduledFor: new Date('2026-10-14T04:00:00Z'),
      startedAt: new Date('2026-10-14T04:00:00Z'),
    });
    const scheduler = createScheduler({ db, jobs: [], log: quiet, realNow });
    expect(await scheduler.recoverStale()).toBe(1);
  });
});

import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';

/**
 * Tâches demandées depuis le dashboard admin (`admin_job_requests`) : une à la fois, par le
 * worker (job `admin-requests`, chaque minute). On lance les mêmes commandes que dans le
 * terminal (`cli.ts job`, `sim-economy-cli.ts`, `sim-duel-cli.ts`) et on garde leur sortie.
 */
export const REQUESTABLE_JOBS = [
  'igdb-sync',
  'translate',
  'season-lifecycle',
  'event-lifecycle',
  'referrals',
  'clan-month',
  'daily-stats',
] as const;

const MAX_OUTPUT = 20_000;
const TIMEOUT_MS = 20 * 60_000;

type Runner = (args: string[]) => Promise<{ ok: boolean; output: string }>;

/** Commande réelle : `tsx <script> …` depuis la racine du dépôt, avec une limite de temps. */
const tsxRunner: Runner = (args) =>
  new Promise((resolve) => {
    execFile(
      'node_modules/.bin/tsx',
      args,
      { cwd: process.cwd(), timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, env: process.env },
      (err, stdout, stderr) => {
        const output = `${stdout}${stderr ? `\n${stderr}` : ''}`.trim();
        resolve({ ok: !err, output: err && !output ? String(err.message) : output });
      },
    );
  });

type Request = {
  id: number;
  kind: string;
  params: Record<string, unknown>;
};

const int = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v ?? def);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : def;
};

/** Arguments de la commande d'une demande ; `null` si la demande n'est pas valable. */
export async function commandFor(r: Request, tmp: string): Promise<string[] | null> {
  if (r.kind === 'job') {
    const name = String(r.params.name ?? '');
    return (REQUESTABLE_JOBS as readonly string[]).includes(name)
      ? ['apps/worker/src/cli.ts', 'job', name]
      : null;
  }
  if (r.kind === 'sim-economy') {
    const args = [
      'apps/worker/src/sim-economy-cli.ts',
      '--players',
      String(int(r.params.players, 200, 10, 2000)),
      '--days',
      String(int(r.params.days, 364, 7, 728)),
    ];
    if (r.params.season) args.push('--season', String(int(r.params.season, 0, 1, 1_000_000)));
    if (r.params.config && typeof r.params.config === 'object') {
      const file = join(tmp, 'config.json');
      await writeFile(file, JSON.stringify(r.params.config));
      args.push('--config', file);
    }
    return args;
  }
  if (r.kind === 'sim-duel') {
    const args = [
      'apps/worker/src/sim-duel-cli.ts',
      '--games',
      String(int(r.params.games, 20_000, 1000, 200_000)),
    ];
    if (r.params.rules && typeof r.params.rules === 'object') {
      args.push('--rules', JSON.stringify(r.params.rules));
    }
    if (r.params.suggestCosts) args.push('--suggest-costs');
    return args;
  }
  return null;
}

export async function runAdminRequests(
  db: Db,
  opts: {
    dryRun?: boolean;
    log?: (m: string) => void;
    run?: Runner;
    /** Tests : attendre la fin de la commande. */
    wait?: boolean;
  } = {},
) {
  // Demande restée « en cours » après un redémarrage : en erreur.
  await db.execute(sql`
    update admin_job_requests set status = 'error', finished_at = now(),
      output = coalesce(output, '') || '\ninterrompu (redémarrage du worker)'
    where status = 'running' and started_at < now() - interval '30 minutes'
  `);
  if (opts.dryRun) {
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from admin_job_requests where status = 'pending'`,
    );
    return { pending: rows[0]!.n };
  }
  // Une seule à la fois ; la commande tourne sans bloquer le planificateur (webhooks…).
  const { rows: running } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from admin_job_requests where status = 'running'`,
  );
  if (running[0]!.n > 0) return { busy: true };
  const { rows } = await db.execute<Request>(sql`
    update admin_job_requests set status = 'running', started_at = now()
    where id = (select id from admin_job_requests where status = 'pending'
                order by requested_at, id limit 1 for update skip locked)
    returning id, kind, params
  `);
  const r = rows[0];
  if (!r) return 'skipped' as const;
  const done = execute(db, r, opts);
  if (opts.wait) await done;
  else done.catch((err) => opts.log?.(`[admin] demande ${r.id} : ${(err as Error).message}`));
  return { id: r.id, started: true };
}

async function execute(db: Db, r: Request, opts: { log?: (m: string) => void; run?: Runner }) {
  const tmp = await mkdtemp(join(tmpdir(), 'pixpedia-req-'));
  try {
    const args = await commandFor(r, tmp);
    const result = args
      ? await (opts.run ?? tsxRunner)(args)
      : { ok: false, output: 'Demande non valable.' };
    opts.log?.(`[admin] demande ${r.id} (${r.kind}) : ${result.ok ? 'faite' : 'en erreur'}`);
    await db.execute(sql`
      update admin_job_requests set status = ${result.ok ? 'done' : 'error'}, finished_at = now(),
        output = ${result.output.slice(-MAX_OUTPUT)}
      where id = ${r.id}
    `);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

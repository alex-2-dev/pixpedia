import { adminNotify } from './season-lifecycle';
import { adminGiftCards, betaReset, translateGames, type AdminGiftFinish } from '@pixpedia/db';
import { parseArgs } from 'node:util';
import { desc, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, createSettings, featureFlags, moderationLog, series, users } from '@pixpedia/db';
import {
  FEATURE_FLAG_KEYS,
  PRESS_START_RULES,
  clanNameSchema,
  isFeatureFlag,
} from '@pixpedia/shared';
import { createSeason, deleteDraftSeason, endSeason, listSeasons } from './seasons';
import { computeSeasonAwards, grantSeasonAwards } from './season-lifecycle';
import { loadIgdbEnv } from './config';
import { IgdbClient } from './igdb/client';
import { reclassifyFromDb, runImport } from './import';
import { loadReferenceData } from './references';
import { rebuildShopPacks } from './pool';
import { probe } from './probe';
import { formatMergeReport, mergeOwnedEditions } from './merge-editions';
import { refreshPopularity } from './popularity';
import { formatReport, emptyReport } from './report';
import { buildJobs } from './jobs';
import { BETA_DISABLED_JOBS, betaEnvProblems, deployEnv } from '@pixpedia/shared';
import { createScheduler, runSchedulerLoop } from './scheduler';
import { printSeries } from './series';

const log = (m: string) => console.log(m);
const DEFAULT_SERIES = 'S0';

const USAGE = `Usage : cli <commande> [options]
  probe                         Vérifie l'accès IGDB et affiche les valeurs utiles aux filtres
  import [--limit N] [--after-id N] [--types 1,2,4] [--no-series]
                                Import complet du catalogue (pagination par id)
  sync [--no-series]            Synchronisation incrémentale (updated_at)
  series [--code S0]            Recalcule une série brouillon (rareté + stats figées)
  merge-editions [--dry-run]    Fusionne les exemplaires possédés des remakes dans la carte d'origine
  popularity                    Télécharge la popularité IGDB (vues, envie, joueurs) de tous les jeux
  shop                          Régénère les packs de la boutique (un par set assez grand)
  reclassify                    Reclasse la quarantaine et les jeux sortis, sans appeler IGDB
  season list                   Liste les saisons
  season create S0 --name "PRESS START" --starts <ISO> --play-days 28 --transition-days 7
                [--number 0] [--theme press-start] [--economy fichier.json] [--dry-run]
                                Crée une saison programmée, avec son set (best-of) et ses réglages
                [--open-ended]  Sans date de fin (fixée plus tard avec « season end »)
  season awards S0 [--grant]     Calcule le classement de fin de saison, puis le verse (--grant)
  season end S0 --play-ends <ISO> [--transition-days 7]
                                Fixe la fin des packs de saison, puis la transition
  season delete S0              Supprime une saison sans joueur (essais)
  flag <FEATURE_…> on|off       Ouvre ou coupe un lot (comme le back-office, inscrit au journal)
  admin <pseudo> [--remove]     Donne (ou retire) l'accès au back-office de modération
  grant combat-pack <pseudo> [--count 1]
                                Crédite des packs de combat (inscrit au journal)
  grant season-pack <pseudo> [--count 1] [--notify]
                                Crédite des packs de saison bonus, saison en cours (inscrit au journal ;
                                --notify : notification « dédommagement » dans la cloche du joueur)
  grant classic-pack <pseudo> [--count 1]
                                Crédite des packs classiques, au-delà du stock maximum (inscrit au journal)
  grant coins <pseudo> --count 500
                                Crédite des coins de test du marché (inscrit au journal)
  grant shards <pseudo> --count 10000
                                Crédite des éclats (tests, compensation ; inscrit aux journaux)
  grant card <pseudo[,pseudo…]> | --all  --card <id>[:holo|:fullart][x2] [--card …]
             --reason "motif" [--free] [--batch <clé>] [--dry-run] [--confirm "TOUS"]
                                Donne des cartes de la part de l'équipe (liées par défaut, --free :
                                libres). Motif obligatoire, inscrit à l'historique des dons et au
                                journal. --all exige --confirm "TOUS" ; --batch relance un envoi
                                interrompu sans doubler personne. Toujours essayer --dry-run d'abord.
  reset-tutorial <pseudo>       Remet le tutoriel du duel à zéro (rejouable, pack à la fin)
  duel reset-ratings [--confirm "COMBAT V2"]
                                Remet l'Elo de duel à zéro (passage au combat v2, inscrit au journal)
  beta-reset [--dry-run] [--confirm "REMISE A ZERO"]
                                Remise à zéro de la bêta (une fois, avant S1). Sauvegarde d'abord !
  translate [--limit 500] [--all] [--concurrency 3] [--dry-run]
                                Traduit les descriptions en français (LibreTranslate, LIBRETRANSLATE_URL)
  clan list                     Liste les clans (tag, nom, membres)
  clan rename <TAG> "<nom>"     Renomme un clan au nom inapproprié (inscrit au journal)
  clan delete <TAG>             Dissout un clan (membres libres tout de suite, inscrit au journal)
  schedule                      Planificateur unique : lance les jobs dus (sync IGDB à WORKER_SYNC_HOUR…)
  jobs                          Liste les jobs et leur dernière exécution
  job <nom> [--dry-run]         Lance un job tout de suite (à sec : rien n'est modifié)`;

function makeIgdb(): IgdbClient {
  const env = loadIgdbEnv();
  return new IgdbClient({
    clientId: env.TWITCH_CLIENT_ID,
    clientSecret: env.TWITCH_CLIENT_SECRET,
    requestsPerSecond: env.IGDB_RPS,
    maxConcurrent: env.IGDB_MAX_CONCURRENCY,
    log,
  });
}

function intOption(v: string | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} doit être un entier positif`);
  return n;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      limit: { type: 'string' },
      'after-id': { type: 'string' },
      'no-series': { type: 'boolean', default: false },
      code: { type: 'string', default: DEFAULT_SERIES },
      remove: { type: 'boolean', default: false },
      types: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      confirm: { type: 'string' },
      name: { type: 'string' },
      number: { type: 'string' },
      starts: { type: 'string' },
      'play-days': { type: 'string' },
      'transition-days': { type: 'string' },
      'play-ends': { type: 'string' },
      'open-ended': { type: 'boolean', default: false },
      grant: { type: 'boolean', default: false },
      count: { type: 'string', default: '1' },
      notify: { type: 'boolean', default: false },
      theme: { type: 'string', default: 'press-start' },
      economy: { type: 'string' },
      all: { type: 'boolean', default: false },
      concurrency: { type: 'string' },
      card: { type: 'string', multiple: true },
      reason: { type: 'string' },
      free: { type: 'boolean', default: false },
      batch: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const command = positionals[0];
  if (!command || values.help) {
    log(USAGE);
    return;
  }

  // Bêta séparée : les jobs qui parlent à l'extérieur sont coupés (docs/plan-beta-separee.md).
  const problems = betaEnvProblems(process.env);
  if (problems.length)
    throw new Error(`[worker] Configuration de la bêta refusée : ${problems.join(' ; ')}`);
  const isBeta = deployEnv(process.env) === 'beta';
  const jobs = buildJobs({ makeIgdb, seriesCode: DEFAULT_SERIES }).filter(
    (j) => !isBeta || !(BETA_DISABLED_JOBS as readonly string[]).includes(j.name),
  );
  if (command === 'schedule') {
    const { db } = createDb();
    // Un job en échec prévient les admins (Discord admin et email), une fois par série d'échecs.
    const notify = adminNotify(db, process.env, log);
    await runSchedulerLoop({
      db,
      jobs,
      log,
      onFailure: (job, message) => notify(`Job ${job} en échec : ${message.slice(0, 300)}`),
    });
    return;
  }
  if (command === 'probe') {
    await probe(makeIgdb(), log);
    return;
  }

  const { db, pool } = createDb();
  try {
    const seriesCode = values['no-series'] ? null : DEFAULT_SERIES;
    switch (command) {
      case 'import':
        await runImport(db, makeIgdb(), {
          kind: 'full',
          limit: intOption(values.limit, 'limit'),
          afterId: intOption(values['after-id'], 'after-id'),
          gameTypes: values.types?.split(',').map((t) => intOption(t.trim(), 'types') as number),
          seriesCode,
          log,
        });
        break;
      case 'sync':
        await runImport(db, makeIgdb(), { kind: 'incremental', seriesCode, log });
        break;
      case 'series': {
        const started = Date.now();
        const report = emptyReport('series');
        report.series = await printSeries(db, values.code, log);
        report.durationMs = Date.now() - started;
        log(formatReport(report));
        break;
      }
      case 'shop': {
        const n = await db.transaction(async (tx) => {
          const [latest] = await tx.select().from(series).orderBy(desc(series.id)).limit(1);
          if (!latest) throw new Error('Aucune série : lancer « series » d’abord.');
          return rebuildShopPacks(tx, latest.id);
        });
        log(`Boutique : ${n} packs actifs.`);
        break;
      }
      case 'jobs': {
        const scheduler = createScheduler({ db, jobs, log });
        for (const { job, last } of await scheduler.status()) {
          const when = last ? `${last.status} le ${last.startedAt.toISOString()}` : 'jamais lancé';
          log(`${job.name.padEnd(14)} ${when}  ·  ${job.description}`);
        }
        break;
      }
      case 'job': {
        const name = positionals[1];
        const job = jobs.find((j) => j.name === name);
        if (!job)
          throw new Error(`Job inconnu « ${name ?? ''} » : ${jobs.map((j) => j.name).join(', ')}`);
        const scheduler = createScheduler({ db, jobs, log });
        await scheduler.runJob(job, scheduler.nowFor(job), values['dry-run']);
        break;
      }
      case 'merge-editions':
        log(formatMergeReport(await mergeOwnedEditions(db, { dryRun: values['dry-run'], log })));
        break;
      case 'popularity':
        await refreshPopularity(db, makeIgdb(), log);
        break;
      case 'reclassify': {
        const n = await reclassifyFromDb(db, await loadReferenceData(db));
        log(`${n} jeux reclassés (quarantaine et sorties passées).`);
        break;
      }
      case 'season': {
        const action = positionals[1];
        if (action === 'list') {
          for (const s of await listSeasons(db)) {
            log(
              `${s.code.padEnd(4)} ${s.status.padEnd(10)} ${s.name} · ${s.startsAt.toISOString()} → ${s.endsAt?.toISOString() ?? 'sans fin'} · ${s.cards} cartes`,
            );
          }
        } else if (action === 'create') {
          const code = positionals[2];
          if (!code || !values.name || !values.starts) {
            throw new Error('season create <code> : --name et --starts sont obligatoires');
          }
          const startsAt = new Date(values.starts);
          if (Number.isNaN(startsAt.getTime())) throw new Error('--starts : date ISO invalide');
          const set = await createSeason(
            db,
            {
              code,
              number: intOption(values.number, 'number') ?? Number(code.replace(/\D/g, '') || 0),
              name: values.name,
              themeSlug: values.theme!,
              startsAt,
              playDays: values['open-ended']
                ? null
                : (intOption(values['play-days'], 'play-days') ?? 84),
              transitionDays: intOption(values['transition-days'], 'transition-days') ?? 7,
              rules: PRESS_START_RULES,
              economy: values.economy
                ? (JSON.parse(
                    readFileSync(
                      resolve(process.env.INIT_CWD ?? process.cwd(), values.economy),
                      'utf8',
                    ),
                  ) as Record<string, unknown>)
                : undefined,
            },
            { dryRun: values['dry-run'], log },
          );
          if (values['dry-run']) {
            for (const e of set.slice(0, 30))
              log(`  #${e.number} ${e.rarity} ${e.era} carte ${e.cardId}`);
            log('  …');
          }
        } else if (action === 'awards') {
          // Récompenses de classement : calcul (à vérifier), puis versement avec --grant.
          const code = positionals[2];
          if (!code) throw new Error('season awards <code> [--grant]');
          if (values.grant) {
            const n = await grantSeasonAwards(db, code, new Date());
            log(`Saison ${code} : ${n} récompenses de classement versées.`);
          } else {
            const r = await computeSeasonAwards(db, createSettings(db, 0), code);
            log(
              `Saison ${code} : ${r.finishers} sets terminés, ${r.top} dans le top 100, ${r.participants} participants. Vérifier le top 100, puis --grant.`,
            );
          }
        } else if (action === 'end') {
          const code = positionals[2];
          const end = new Date(values['play-ends'] ?? '');
          if (!code || Number.isNaN(end.getTime())) {
            throw new Error('season end <code> --play-ends <ISO> [--transition-days 7]');
          }
          const r = await endSeason(
            db,
            code,
            end,
            intOption(values['transition-days'], 'transition-days') ?? 7,
          );
          log(
            `Saison ${code} : fin des packs le ${r.playEndsAt.toISOString()}, fin le ${r.endsAt.toISOString()}.`,
          );
        } else if (action === 'delete') {
          const code = positionals[2] ?? values.code;
          if (!code || code === DEFAULT_SERIES) throw new Error('season delete S0');
          await deleteDraftSeason(db, code);
          log(`Saison ${code} supprimée.`);
        } else {
          throw new Error('season list | create | end | delete');
        }
        break;
      }
      case 'flag': {
        const [key, state] = positionals.slice(1);
        if (!key || !isFeatureFlag(key) || (state !== 'on' && state !== 'off')) {
          throw new Error(`Usage : cli flag <${FEATURE_FLAG_KEYS.join('|')}> on|off`);
        }
        const enabled = state === 'on';
        await db.transaction(async (tx) => {
          await tx
            .insert(featureFlags)
            .values({ key, enabled })
            .onConflictDoUpdate({
              target: featureFlags.key,
              set: { enabled, updatedAt: sql`now()`, updatedBy: null },
            });
          await tx
            .insert(moderationLog)
            .values({ adminId: null, action: 'flag', details: { key, enabled, by: 'cli' } });
        });
        log(`${key} : ${enabled ? 'ouvert' : 'coupé'}.`);
        break;
      }
      case 'grant': {
        // Packs de combat offerts (tests, compensation) : jamais vendus, comme les autres.
        const [kind, username] = positionals.slice(1);
        if (kind === 'card') {
          // Dons de cartes de l'équipe (12/12) : service commun `adminGiftCards` (packages/db).
          const usage =
            'Usage : cli grant card <pseudo[,pseudo…]> | --all --card <id>[:holo|:fullart][x2] --reason "motif" [--free] [--dry-run]';
          if (!values.reason || !values.card?.length || (!username && !values.all)) {
            throw new Error(usage);
          }
          if (username && values.all) throw new Error('Un pseudo ou --all, pas les deux.');
          const cards = values.card.map((spec) => {
            const m = /^(\d+)(?::(normal|holo|fullart))?(?:x(\d+))?$/.exec(spec.trim());
            if (!m)
              throw new Error(`Carte mal écrite : « ${spec} » (ex. 1234, 1234:holo, 1234x2).`);
            return {
              cardId: Number(m[1]),
              finish: (m[2] ?? 'normal') as AdminGiftFinish,
              count: m[3] ? Number(m[3]) : 1,
            };
          });
          const dryRun = values['dry-run'];
          if (values.all && !dryRun && values.confirm !== 'TOUS') {
            throw new Error(
              'Don à tous les joueurs : ajouter --confirm "TOUS" (après un --dry-run).',
            );
          }
          const r = await adminGiftCards(db, {
            adminId: null,
            to: values.all ? 'all' : username!.split(','),
            cards,
            bound: !values.free,
            reason: values.reason,
            dryRun,
            now: new Date(),
            batch: values.batch,
          });
          const list = r.cards
            .map(
              (c) =>
                `${c.count} × ${c.name} (${c.rarity}${c.finish !== 'normal' ? `, ${c.finish}` : ''})`,
            )
            .join(', ');
          if (r.notFound.length) log(`Introuvables ou bannis : ${r.notFound.join(', ')}`);
          log(
            `${dryRun ? '[à sec] ' : ''}${list} → ${r.recipients} joueur(s), cartes ${r.bound ? 'liées' : 'libres'}` +
              `${r.alreadyServed ? `, ${r.alreadyServed} déjà servi(s)` : ''}. Envoi « ${r.batch} ».`,
          );
          break;
        }
        const n = intOption(values.count, 'count') ?? 1;
        if (kind === 'coins') {
          // Coins de test du marché (aucun achat de coins n'existe encore) : 100 000 au plus.
          if (!username || n < 1 || n > 100_000) {
            throw new Error('Usage : cli grant coins <pseudo> --count 500 (100 000 au plus)');
          }
          const done = await db.transaction(async (tx) => {
            const rows = await tx
              .update(users)
              .set({ coins: sql`${users.coins} + ${n}` })
              .where(sql`lower(${users.username}) = lower(${username})`)
              .returning({ id: users.id, username: users.username, coins: users.coins });
            if (!rows.length) throw new Error(`Aucun joueur « ${username} ».`);
            await tx.execute(sql`
              insert into currency_ledger (user_id, currency, delta, reason)
              values (${rows[0]!.id}, 'coins', ${n}, 'admin_grant')
            `);
            await tx.insert(moderationLog).values({
              adminId: null,
              action: 'grant',
              details: { kind: 'coins', userId: rows[0]!.id, count: n, by: 'cli' },
            });
            return rows[0]!;
          });
          log(`${done.username} : +${n} coins (${done.coins} au total).`);
          break;
        }
        if (kind === 'shards') {
          // Éclats offerts par l'équipe (tests de la forge, compensation) : 100 000 au plus,
          // inscrits au journal des monnaies et au journal admin.
          if (!username || n < 1 || n > 100_000) {
            throw new Error('Usage : cli grant shards <pseudo> --count 10000 (100 000 au plus)');
          }
          const done = await db.transaction(async (tx) => {
            const rows = await tx
              .update(users)
              .set({ shards: sql`${users.shards} + ${n}` })
              .where(sql`lower(${users.username}) = lower(${username})`)
              .returning({ id: users.id, username: users.username, shards: users.shards });
            if (!rows.length) throw new Error(`Aucun joueur « ${username} ».`);
            await tx.execute(sql`
              insert into currency_ledger (user_id, currency, delta, reason)
              values (${rows[0]!.id}, 'shards', ${n}, 'admin_grant')
            `);
            await tx.insert(moderationLog).values({
              adminId: null,
              action: 'grant',
              details: { kind: 'shards', userId: rows[0]!.id, count: n, by: 'cli' },
            });
            return rows[0]!;
          });
          log(`${done.username} : +${n} éclats (${done.shards} au total).`);
          break;
        }
        if (kind === 'season-pack') {
          // Packs de saison bonus (compensation) : comme ceux du passe, ils ne disparaissent pas à minuit.
          if (!username || n < 1 || n > 50) {
            throw new Error('Usage : cli grant season-pack <pseudo> [--count 1] (50 au plus)');
          }
          const done = await db.transaction(async (tx) => {
            const rows = await tx.execute<{
              id: number;
              username: string;
              code: string;
              bonus: number;
            }>(sql`
              update user_seasons us set bonus_packs = us.bonus_packs + ${n}
              from users u, seasons s
              where us.user_id = u.id and us.season_id = s.id and s.status = 'active'
                and lower(u.username) = lower(${username})
              returning u.id, u.username, s.code, us.bonus_packs as bonus
            `);
            const row = rows.rows[0];
            if (!row) throw new Error(`Aucun joueur « ${username} » inscrit à la saison en cours.`);
            if (values.notify) {
              await tx.execute(sql`
                insert into notifications (user_id, kind, payload, created_at)
                values (${row.id}, 'season_packs',
                  ${JSON.stringify({ amount: n, source: 'compensation' })}::jsonb, now())
              `);
            }
            await tx.insert(moderationLog).values({
              adminId: null,
              action: 'grant',
              details: {
                kind: 'season_pack',
                userId: row.id,
                season: row.code,
                count: n,
                notified: values.notify,
                by: 'cli',
              },
            });
            return row;
          });
          log(`${done.username} : +${n} pack(s) de saison ${done.code} (${done.bonus} en bonus).`);
          break;
        }
        if (kind === 'classic-pack') {
          // Packs classiques (compensation) : le stock peut dépasser le maximum, la recharge reprend
          // une fois redescendu en dessous (`computePackStock`).
          if (!username || n < 1 || n > 50) {
            throw new Error('Usage : cli grant classic-pack <pseudo> [--count 1] (50 au plus)');
          }
          const done = await db.transaction(async (tx) => {
            const rows = await tx
              .update(users)
              .set({ packsAvailable: sql`${users.packsAvailable} + ${n}` })
              .where(sql`lower(${users.username}) = lower(${username})`)
              .returning({ id: users.id, username: users.username, packs: users.packsAvailable });
            if (!rows.length) throw new Error(`Aucun joueur « ${username} ».`);
            await tx.insert(moderationLog).values({
              adminId: null,
              action: 'grant',
              details: { kind: 'classic_pack', userId: rows[0]!.id, count: n, by: 'cli' },
            });
            return rows[0]!;
          });
          log(`${done.username} : +${n} pack(s) classique(s) (${done.packs} en stock).`);
          break;
        }
        if (kind !== 'combat-pack' || !username || n < 1 || n > 20) {
          throw new Error('Usage : cli grant combat-pack <pseudo> [--count 1] (20 au plus)');
        }
        const granted = await db.transaction(async (tx) => {
          const rows = await tx
            .update(users)
            .set({ combatPacks: sql`${users.combatPacks} + ${n}` })
            .where(sql`lower(${users.username}) = lower(${username})`)
            .returning({ id: users.id, username: users.username, combatPacks: users.combatPacks });
          if (!rows.length) throw new Error(`Aucun joueur « ${username} ».`);
          await tx.insert(moderationLog).values({
            adminId: null,
            action: 'grant',
            details: { kind: 'combat_pack', userId: rows[0]!.id, count: n, by: 'cli' },
          });
          return rows[0]!;
        });
        log(`${granted.username} : +${n} pack(s) de combat (${granted.combatPacks} en stock).`);
        break;
      }
      case 'clan': {
        const [action, tag, name] = positionals.slice(1);
        if (action === 'list') {
          const { rows } = await db.execute<{ tag: string; name: string; n: number }>(sql`
            select c.tag, c.name, count(m.user_id)::int as n from clans c
            left join clan_members m on m.clan_id = c.id group by c.id order by c.tag
          `);
          for (const r of rows) log(`${r.tag.padEnd(5)} ${r.name} (${r.n} membres)`);
          break;
        }
        // Lever le délai avant de créer ou rejoindre un clan (joueur qui a quitté le sien).
        if (action === 'cooldown-clear') {
          const username = tag;
          if (!username) throw new Error('Usage : cli clan cooldown-clear <pseudo>');
          const [user] = (
            await db.execute<{ id: number }>(
              sql`select id from users where lower(username) = lower(${username})`,
            )
          ).rows;
          if (!user) throw new Error(`Aucun joueur « ${username} ».`);
          await db.transaction(async (tx) => {
            const { rows } = await tx.execute<{ until: Date }>(
              sql`delete from clan_cooldowns where user_id = ${user.id} returning until`,
            );
            await tx.insert(moderationLog).values({
              adminId: null,
              action: 'clan_cooldown_clear',
              details: { userId: user.id, username, until: rows[0]?.until ?? null, by: 'cli' },
            });
            log(
              rows.length
                ? `${username} : délai de clan levé (il courait jusqu'au ${new Date(rows[0]!.until).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}).`
                : `${username} n'avait pas de délai de clan.`,
            );
          });
          break;
        }
        if (
          !tag ||
          (action !== 'rename' && action !== 'delete') ||
          (action === 'rename' && !name)
        ) {
          throw new Error(
            'Usage : cli clan list | clan rename <TAG> "<nom>" | clan delete <TAG> | clan cooldown-clear <pseudo>',
          );
        }
        const [clan] = (
          await db.execute<{ id: number; name: string }>(
            sql`select id, name from clans where upper(tag) = upper(${tag})`,
          )
        ).rows;
        if (!clan) throw new Error(`Aucun clan « ${tag} ».`);
        await db.transaction(async (tx) => {
          if (action === 'rename') {
            const parsed = clanNameSchema.safeParse(name);
            if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
            await tx.execute(sql`update clans set name = ${parsed.data} where id = ${clan.id}`);
          } else {
            await tx.execute(sql`delete from clans where id = ${clan.id}`);
          }
          await tx.insert(moderationLog).values({
            adminId: null,
            action: action === 'rename' ? 'clan_rename' : 'clan_delete',
            details: { clanId: clan.id, tag, before: clan.name, after: name ?? null, by: 'cli' },
          });
        });
        log(action === 'rename' ? `${tag} : « ${clan.name} » → « ${name} ».` : `${tag} dissous.`);
        break;
      }
      case 'translate': {
        // Descriptions en français (lot 9) : cartes de la série d'abord, `--all` pour tout.
        const report = await translateGames(db, {
          url: process.env.LIBRETRANSLATE_URL,
          scope: values.all ? 'all' : 'tradable',
          limit: intOption(values.limit, 'limit') ?? 500,
          dryRun: values['dry-run'],
          concurrency: intOption(values.concurrency, 'concurrency') ?? 3,
          log,
        });
        log(
          `${values['dry-run'] ? '(à sec) ' : ''}${report.games} jeux, ${report.chars.toLocaleString('fr-FR')} caractères : ` +
            `${report.translated} traduits, ${report.review} manuels à revoir, ${report.failed} échecs.`,
        );
        break;
      }
      case 'reset-tutorial': {
        const username = positionals[1];
        if (!username) throw new Error('Usage : cli reset-tutorial <pseudo>');
        const done = await db.transaction(async (tx) => {
          const rows = await tx
            .update(users)
            .set({ tutorialDuelDoneAt: null, tutorialDuelStep: 0 })
            .where(sql`lower(${users.username}) = lower(${username})`)
            .returning({ id: users.id, username: users.username });
          if (!rows.length) throw new Error(`Aucun joueur « ${username} ».`);
          // Un tutoriel en cours est abandonné : le suivant repart du tour 1.
          await tx.execute(sql`
            update duels set status = 'over', reason = 'forfeit', ended_at = now(), turn_deadline = null
            where p0 = ${rows[0]!.id} and mode = 'tutorial' and status = 'active'
          `);
          await tx.insert(moderationLog).values({
            adminId: null,
            action: 'reset_tutorial',
            details: { userId: rows[0]!.id, by: 'cli' },
          });
          return rows[0]!;
        });
        log(`${done.username} : tutoriel du duel remis à zéro.`);
        break;
      }
      case 'duel': {
        // Combat v2 (31/10) : les cotes du combat v1 ne veulent plus rien dire, on repart à 1000.
        if (positionals[1] !== 'reset-ratings') {
          throw new Error('Usage : cli duel reset-ratings [--confirm "COMBAT V2"]');
        }
        const { rows } = await db.execute<{ n: number }>(
          sql`select count(*)::int as n from duel_ratings`,
        );
        if (values.confirm !== 'COMBAT V2') {
          log(
            `${rows[0]!.n} cote(s) de duel seraient remises à zéro. Relance avec --confirm "COMBAT V2".`,
          );
          break;
        }
        await db.transaction(async (tx) => {
          await tx.execute(sql`delete from duel_ratings`);
          await tx.insert(moderationLog).values({
            adminId: null,
            action: 'duel_ratings_reset',
            details: { ratings: rows[0]!.n, reason: 'combat v2', by: 'cli' },
          });
        });
        log(`${rows[0]!.n} cote(s) de duel remises à zéro (combat v2).`);
        break;
      }
      case 'beta-reset': {
        const dryRun = values['dry-run'];
        if (!dryRun && values.confirm !== 'REMISE A ZERO') {
          throw new Error(
            'Remise à zéro réelle : sauvegarde la base, puis relance avec --confirm "REMISE A ZERO" (ou --dry-run pour voir).',
          );
        }
        const r = await betaReset(db, {
          now: new Date(),
          dryRun,
          keepS0Cosmetics: process.env.BETA_RESET_KEEP_S0_COSMETICS !== 'false',
          adminId: null,
        });
        for (const a of r.accounts) {
          log(
            `${a.username.padEnd(20)} ${a.copies} exemplaires, ${a.shards} éclats, ${a.boundShards} liés, ` +
              `${a.coins} coins, ${a.packs} packs, ${a.seasonXp} XP, ${a.achievements} succès, Elo ${a.elo ?? '—'}`,
          );
        }
        log(
          `${dryRun ? 'À remettre à zéro' : 'Remis à zéro'} avant ${r.season} : ` +
            Object.entries(r.totals)
              .map(([k, v]) => `${k} ${v}`)
              .join(', '),
        );
        break;
      }
      case 'admin': {
        const username = positionals[1];
        if (!username) throw new Error('Pseudo manquant : cli admin <pseudo>');
        const updated = await db
          .update(users)
          .set({ role: values.remove ? 'player' : 'admin' })
          .where(sql`lower(${users.username}) = lower(${username})`)
          .returning({ username: users.username, role: users.role });
        if (!updated.length) throw new Error(`Aucun joueur « ${username} ».`);
        log(`${updated[0]!.username} : ${updated[0]!.role}.`);
        break;
      }
      default:
        log(USAGE);
        process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

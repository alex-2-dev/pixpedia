import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { createDb, createSettings, seasons } from '@pixpedia/db';
import { endSeason } from '../../worker/src/seasons';
import { grantSeasonAwards, runSeasonLifecycle } from '../../worker/src/season-lifecycle';
import { buildApp } from './app';

/**
 * Bac à sable du planificateur (spec §26.3 quinquies, critère de la feuille de route) : sur une
 * **copie** de la base (`pixpedia_sandbox`, jamais la vraie), des comptes de test jouent S0,
 * la remise à zéro de la bêta (simulée : la commande arrive au lot 10), puis S1 CONSOLE WARS, avec une
 * horloge accélérée. Tout passe par la vraie API (en mémoire) et le vrai job `season-lifecycle`.
 * Aucun email ni webhook ne part. Lancement : `pnpm sandbox` (scripts/sandbox.sh).
 *
 *   --bots 20 --play-days 91 --transition-days 7 --seed 1   (vraies durées, par défaut)
 *   --play-days 7 --transition-days 2                       (essai rapide : simulation sautée)
 */
const { values } = parseArgs({
  options: {
    bots: { type: 'string', default: '20' },
    'play-days': { type: 'string', default: '91' },
    'transition-days': { type: 'string', default: '7' },
    seed: { type: 'string', default: '1' },
  },
});
const url = process.env.DATABASE_URL ?? '';
if (!/\/pixpedia_sandbox(\?|$)/.test(url)) {
  console.error('Bac à sable : DATABASE_URL doit viser la base pixpedia_sandbox (une copie).');
  process.exit(1);
}
const BOTS = Number(values.bots);
const PLAY_DAYS = Number(values['play-days']);
const TRANSITION_DAYS = Number(values['transition-days']);
const STEP = 6 * 3_600_000;
const DAY = 86_400_000;

// Hasard reproductible pour le comportement des comptes (le tirage des packs, lui, reste celui
// du jeu, `crypto.randomInt`).
let seed = Number(values.seed) >>> 0;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const log = (m: string) => console.log(m);
const { db, pool } = createDb(url);
const settings = createSettings(db, 0);
let clock = new Date();
const app = await buildApp({
  db,
  settings,
  now: () => clock,
  rateLimit: false,
  cookieSecure: false,
  registrationMode: 'open',
  mailer: { configured: false, send: async () => false },
});
const notices: string[] = [];
const notify = async (m: string) => void notices.push(`${clock.toISOString().slice(0, 16)} ${m}`);
const errors = new Map<string, number>();
const fail = (what: string, status: number) =>
  errors.set(`${what} ${status}`, (errors.get(`${what} ${status}`) ?? 0) + 1);

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  payload?: unknown,
) {
  const res = await app.inject({
    method,
    url: path,
    headers: { cookie },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  if (res.statusCode >= 400) {
    const code = (res.json() as { error?: string }).error ?? '';
    fail(`${method} ${path.replace(/\d+/g, ':n')} ${code}`, res.statusCode);
    if (process.env.SANDBOX_DEBUG)
      log(`  ! ${clock.toISOString().slice(0, 16)} ${method} ${path} ${res.statusCode} ${code}`);
  }
  return res;
}

async function register(name: string): Promise<{ cookie: string; id: number }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    headers: { 'cf-connecting-ip': `10.99.${Math.floor(rnd() * 250)}.${Math.floor(rnd() * 250)}` },
    payload: {
      username: name,
      email: `${name}@bac-a-sable.pixpedia.fr`,
      password: 'bac-a-sable-mot-de-passe',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  if (res.statusCode !== 201) throw new Error(`Inscription ${name} : ${res.body}`);
  const c = res.cookies.find((x) => x.name === 'pixpedia_session')!;
  return { cookie: `${c.name}=${c.value}`, id: res.json().user.id };
}

try {
  log(
    `Bac à sable : ${BOTS} comptes, saisons de ${PLAY_DAYS} jours de jeu + ${TRANSITION_DAYS} de transition.`,
  );
  // Tous les lots du planificateur ouverts, dans la copie seulement.
  for (const key of [
    'FEATURE_ECONOMY',
    'FEATURE_SEASONS',
    'FEATURE_SEASON_REWARDS',
    'FEATURE_SEASON_PLANNER',
  ]) {
    await db.execute(sql`
      insert into feature_flags (key, enabled) values (${key}, true)
      on conflict (key) do update set enabled = true
    `);
  }
  settings.invalidate();

  // 1. S0 : fin fixée (jours de jeu raccourcis), saisons d'essai précédentes effacées.
  await db.execute(
    sql`delete from seasons where code in ('S1', 'S2') and status in ('draft', 'ready', 'scheduled')`,
  );
  const [s0] = await db.select().from(seasons).where(eq(seasons.code, 'S0'));
  if (!s0) throw new Error('Pas de S0 dans la copie.');
  const s0End = await endSeason(
    db,
    'S0',
    new Date(clock.getTime() + PLAY_DAYS * DAY),
    TRANSITION_DAYS,
  );
  log(
    `S0 : fin des packs le ${s0End.playEndsAt.toISOString()}, fin le ${s0End.endsAt.toISOString()}.`,
  );

  // 2. Deux admins de test, S1 (CONSOLE WARS, décision du 06/12) importée puis préparée dans le planificateur.
  const tag = randomUUID().slice(0, 6);
  const admins = [await register(`bac_a_${tag}`), await register(`bac_b_${tag}`)];
  await db.execute(
    sql`update users set role = 'admin' where id in (${admins[0]!.id}, ${admins[1]!.id})`,
  );
  let start = s0End.endsAt;
  for (const file of ['S1-console-wars']) {
    const data = JSON.parse(
      readFileSync(new URL(`../../../seasons/${file}.json`, import.meta.url), 'utf8'),
    );
    Object.assign(data, {
      startsAt: start.toISOString(),
      playDays: PLAY_DAYS,
      transitionDays: TRANSITION_DAYS,
    });
    const imp = await call(admins[0]!.cookie, 'POST', '/admin/seasons/import', data);
    if (imp.statusCode !== 201) throw new Error(`Import ${data.code} : ${imp.body}`);
    const code = data.code as string;
    const a = admins[0]!.cookie;
    await call(a, 'POST', `/admin/seasons/${code}/simulate`);
    await call(a, 'POST', `/admin/seasons/${code}/preview-validated`);
    for (const ad of admins)
      await call(ad.cookie, 'POST', `/admin/seasons/${code}/approve`, { approve: true });
    const ready = await call(a, 'POST', `/admin/seasons/${code}/status`, { to: 'ready' });
    const sched = await call(a, 'POST', `/admin/seasons/${code}/status`, { to: 'scheduled' });
    log(
      `${code} : prête ${ready.statusCode === 200 ? 'oui' : `non (${ready.body})`}, programmée ${sched.statusCode === 200 ? 'oui' : `non (${sched.body})`}, début ${start.toISOString()}.`,
    );
    // Essai rapide : une saison raccourcie ne peut pas tenir la cible de la simulation (set fini
    // vers la semaine 8). Seul ce contrôle est sauté, et c'est écrit dans le rapport.
    const failing = ready.statusCode === 409 ? (ready.json().failing as string[]) : [];
    if (failing.length === 1 && failing[0] === 'simulation' && PLAY_DAYS < 42) {
      await db.update(seasons).set({ status: 'scheduled' }).where(eq(seasons.code, code));
      log(
        `  ${code} : saison raccourcie, simulation sautée, programmée directement (copie seulement).`,
      );
    }
    const [row] = await db.select().from(seasons).where(eq(seasons.code, code));
    start = row!.endsAt!;
  }
  const end = new Date(start.getTime() + DAY);

  // 3. Les comptes, par part des jours où ils jouent : assidus (tous les jours, à chaque
  //    créneau), réguliers (5 jours sur 7), occasionnels (2 jours sur 7) ; un jour de jeu, un
  //    régulier ou un occasionnel passe une seule fois, à une heure au hasard.
  const profiles = [
    ['assidu', 1],
    ['régulier', 5 / 7],
    ['occasionnel', 2 / 7],
  ] as const;
  const bots: {
    cookie: string;
    id: number;
    profile: string;
    rate: number;
    visitStep: number | null;
  }[] = [];
  for (let i = 0; i < BOTS; i++) {
    const [profile, rate] = profiles[i % profiles.length]!;
    bots.push({ ...(await register(`bac_${i}_${tag}`)), profile, rate, visitStep: null });
  }
  // Éligibles au classement (copie seulement) : email vérifié, compte d'avant le début de S0.
  await db.execute(sql`
    update users set email_verified_at = ${clock},
      created_at = ${new Date(s0.startsAt.getTime() - DAY)}
    where username like ${`bac\\_%\\_${tag}`}
  `);

  // 4. Horloge accélérée, par pas de 6 h, jusqu'au lendemain de la fin de S1.
  const timeline: string[] = [];
  let opened = 0;
  let granted = new Set<string>();
  while (clock < end) {
    // Remise à zéro de la bêta, simulée juste avant le début de S1 (commande au lot 10).
    const [s1] = await db.select().from(seasons).where(eq(seasons.code, 'S1'));
    if (
      s1?.requiresBetaReset &&
      !s1.betaResetAt &&
      clock.getTime() >= s1.startsAt.getTime() - STEP
    ) {
      await db.update(seasons).set({ betaResetAt: clock }).where(eq(seasons.id, s1.id));
      timeline.push(`${clock.toISOString().slice(0, 16)} remise à zéro de la bêta (simulée)`);
    }
    const report = await runSeasonLifecycle(db, settings, clock, {
      dryRun: false,
      log: () => {},
      notify,
    });
    for (const [code, state] of Object.entries(report)) {
      if (code !== 'announcements' && typeof state === 'string') {
        timeline.push(`${clock.toISOString().slice(0, 16)} ${code} → ${state}`);
        // Vérification du top 100 simulée : versement juste après le calcul.
        if (state === 'transition' && !granted.has(code)) {
          granted = new Set([...granted, code]);
          const n = await grantSeasonAwards(db, code, clock);
          timeline.push(
            `${clock.toISOString().slice(0, 16)} ${code} : ${n} récompenses de classement versées`,
          );
        }
      }
    }
    // Début d'un jour de jeu : qui joue aujourd'hui, et à quel créneau (0 à 3).
    const stepOfDay = Math.floor((clock.getTime() % DAY) / STEP);
    if (stepOfDay === 0) {
      for (const bot of bots) {
        bot.visitStep = rnd() < bot.rate ? Math.floor(rnd() * 4) : null;
      }
    }
    for (const bot of bots) {
      if (bot.profile !== 'assidu' && bot.visitStep !== stepOfDay) continue;
      const res = await call(bot.cookie, 'GET', '/season');
      if (res.statusCode !== 200) continue;
      const view = res.json();
      // Saison à factions : le camp est choisi à la première visite.
      const f = await call(bot.cookie, 'GET', '/season/factions');
      if (
        f.statusCode === 200 &&
        f.json().factions.length &&
        !f.json().mine &&
        f.json().canChoose
      ) {
        const list = f.json().factions as { slug: string }[];
        await call(bot.cookie, 'POST', '/season/faction', {
          slug: list[Math.floor(rnd() * list.length)]!.slug,
        });
      }
      // Comme le bouton de la page : rien à ouvrir hors des jours de jeu (transition).
      const toOpen = view.season.playing ? view.daily.available + view.bonusPacks : 0;
      for (let k = 0; k < toOpen; k++) {
        const o = await call(bot.cookie, 'POST', '/packs/open', {
          packTypeId: view.packTypeId,
          idempotencyKey: randomUUID(),
        });
        if (o.statusCode !== 200) break;
        await call(bot.cookie, 'POST', `/packs/openings/${o.json().openingId}/reveal-all`);
        opened++;
      }
    }
    clock = new Date(clock.getTime() + STEP);
  }

  // 5. Rapport.
  log(`\nPacks de saison ouverts : ${opened}.`);
  log('\nFrise jouée :');
  for (const t of timeline) log(`  ${t}`);
  log('\nAlertes admin :');
  for (const n of notices) log(`  ${n}`);
  const { rows } = await db.execute<{
    code: string;
    status: string;
    extended_days: number;
    total: number;
    players: number;
    participants: number;
    finishers: number;
    median: number | null;
    hof: number;
    claims: number;
  }>(sql`
    select s.code, s.status, s.extended_days,
      (select count(*)::int from season_cards sc where sc.season_id = s.id) as total,
      (select count(*)::int from user_seasons us join users u on u.id = us.user_id
         where us.season_id = s.id and u.username like 'bac\\_%') as players,
      (select count(*)::int from user_seasons us join users u on u.id = us.user_id
         where us.season_id = s.id and us.participant_number is not null and u.username like 'bac\\_%') as participants,
      (select count(*)::int from user_seasons us join users u on u.id = us.user_id
         where us.season_id = s.id and us.completed_at is not null and u.username like 'bac\\_%') as finishers,
      (select percentile_cont(0.5) within group (order by n)::int from (
         select count(*) as n from user_cards uc join users u on u.id = uc.user_id
         where uc.season_id = s.id and u.username like 'bac\\_%' group by uc.user_id) x) as median,
      (select count(*)::int from user_cards uc join season_cards sc
         on sc.season_id = uc.season_id and sc.card_id = uc.card_id join users u on u.id = uc.user_id
         where uc.season_id = s.id and sc.rarity = 'hof' and u.username like 'bac\\_%') as hof,
      (select count(*)::int from season_tier_claims c join users u on u.id = c.user_id
         where c.season_id = s.id and u.username like 'bac\\_%') as claims
    from seasons s where s.code in ('S0', 'S1', 'S2') order by s.number
  `);
  log('\nSaisons :');
  for (const r of rows) {
    log(
      `  ${r.code} ${r.status.padEnd(10)} ${r.players} joueurs, ${r.participants} participants, ` +
        `${r.finishers} sets finis, médiane ${r.median ?? 0}/${r.total} cartes, ${r.hof} Hall of Fame, ` +
        `${r.claims} paliers versés${r.extended_days ? `, prolongée de ${r.extended_days} j` : ''}`,
    );
  }
  const { rows: factions } = await db.execute<{
    faction_slug: string;
    points: number;
    players: number;
  }>(sql`
    select faction_slug, sum(points)::int as points, count(distinct user_id)::int as players
    from faction_points p join seasons s on s.id = p.season_id where s.code = 'S1'
    group by faction_slug order by 2 desc
  `);
  if (factions.length) {
    log('\nFactions de S1 :');
    for (const f of factions)
      log(`  ${f.faction_slug.padEnd(12)} ${f.points} points, ${f.players} joueurs`);
  }
  const { rows: cos } = await db.execute<{ kind: string; n: number }>(sql`
    select kind, count(*)::int as n from user_cosmetics c join users u on u.id = c.user_id
    where u.username like 'bac\\_%' group by kind order by kind
  `);
  log(`\nCosmétiques versés : ${cos.map((c) => `${c.kind} ${c.n}`).join(' · ') || 'aucun'}.`);
  log(
    errors.size
      ? `\nRéponses en erreur :\n${[...errors].map(([k, n]) => `  ${k} ×${n}`).join('\n')}`
      : '\nAucune réponse en erreur.',
  );
} finally {
  await app.close();
  await pool.end();
}

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { createDb, createSettings } from '@pixpedia/db';
import {
  ECONOMY_KEYS,
  RARITY_KEYS,
  SIM_PROFILES,
  NO_SUBSCRIPTION,
  isEconomyKey,
  parseEconomyValue,
  seasonRankGap,
  simulateProfile,
  simulateRuns,
  summarizeRuns,
  type SimSubscription,
  type EconomyConfig,
  type ProfileSummary,
  type Rarity,
} from '@pixpedia/shared';

/**
 * `pnpm sim:economy` (spec §26.13) : simule l'économie sur les vraies données (taille du pack
 * de base par rareté, prix de la boutique) et les réglages d'`economy_config`.
 *
 *   --days 364 --players 200 --seed 1 --profile régulier
 *   --season-days 91 --play-days 84   (S0 : --season-days 35 --play-days 28)
 *   --config fichier.json             (réglages à essayer, ex. {"recycle.weeklyCap": 800})
 *   --no-seasons                      (économie classique seule)
 *   --subscription '{"dailyBoundPack":1,"passXpBonus":0.1,"featuredChoice":2}'
 *                                     (chantier C2 : abonnés comparés aux non-abonnés, mêmes vies)
 */
const { values } = parseArgs({
  options: {
    days: { type: 'string', default: '364' },
    players: { type: 'string', default: '200' },
    seed: { type: 'string', default: '1' },
    profile: { type: 'string' },
    'season-days': { type: 'string', default: '91' },
    'play-days': { type: 'string', default: '84' },
    season: { type: 'string' },
    config: { type: 'string' },
    'no-seasons': { type: 'boolean', default: false },
    subscription: { type: 'string' },
  },
});

const int = (v: string | undefined, name: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} doit être un entier positif`);
  return n;
};

const { db, pool } = createDb();
try {
  const days = int(values.days, 'days');
  const eco: EconomyConfig = {
    ...(await createSettings(db).economy(values.season ? int(values.season, 'season') : null)),
  };
  if (values.config) {
    const overrides = JSON.parse(
      readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), values.config), 'utf8'),
    ) as Record<string, unknown>;
    for (const [key, value] of Object.entries(overrides)) {
      if (!isEconomyKey(key))
        throw new Error(`Réglage inconnu : ${key} (${ECONOMY_KEYS.join(', ')})`);
      const parsed = parseEconomyValue(key, value);
      if (!parsed.ok) throw new Error(`${key} : ${parsed.error}`);
      (eco as Record<string, unknown>)[key] = parsed.value;
    }
  }

  const { rows: pool_ } = await db.execute<{ rarity: Rarity; n: number }>(sql`
    select d.rarity, d.n from draw_pool_counts d join pack_types p on p.id = d.pack_type_id
    where p.code = 'standard'
  `);
  const classicPool = Object.fromEntries(RARITY_KEYS.map((r) => [r, 0])) as Record<Rarity, number>;
  for (const r of pool_) classicPool[r.rarity] = r.n;
  const { rows: shop } = await db.execute<{ avg: number | null }>(sql`
    select avg(cost)::float as avg from pack_types where is_active and filter ? 'set'
  `);
  const shopPrice = Math.round(shop[0]?.avg ?? eco['shop.prices'].medium);

  const world = {
    classicPool,
    shopPrice,
    seasonDays: int(values['season-days'], 'season-days'),
    seasonPlayDays: int(values['play-days'], 'play-days'),
    seasons: !values['no-seasons'],
  };
  const checkpoints = [7, 30, 90, 364].filter((d) => d <= days);
  if (!checkpoints.includes(days)) checkpoints.push(days);
  const profiles = values.profile
    ? SIM_PROFILES.filter((p) => p.name === values.profile)
    : SIM_PROFILES;
  if (!profiles.length)
    throw new Error(`Profil inconnu : ${SIM_PROFILES.map((p) => p.name).join(', ')}`);

  console.log(
    `Simulation : ${days} jours, ${values.players} joueurs par profil, graine ${values.seed}.`,
  );
  console.log(
    `Pack de base : ${RARITY_KEYS.map((r) => `${r} ${classicPool[r]}`).join(' · ')} ; boutique ${shopPrice} éclats en moyenne.`,
  );
  console.log(
    world.seasons
      ? `Saisons de ${world.seasonDays} jours (${world.seasonPlayDays} de jeu), set de ${Object.values(eco['seasonSet.distribution']).reduce((a, b) => a + b, 0)} cartes.\n`
      : 'Sans saisons.\n',
  );

  if (values.subscription) {
    const raw = JSON.parse(values.subscription) as Partial<SimSubscription>;
    const sub: SimSubscription = { ...NO_SUBSCRIPTION, ...raw };
    if (
      !Number.isInteger(sub.dailyBoundPack) ||
      sub.dailyBoundPack < 0 ||
      !(sub.passXpBonus >= 0 && sub.passXpBonus <= 1) ||
      !Number.isInteger(sub.featuredChoice) ||
      sub.featuredChoice < 1
    )
      throw new Error(
        '--subscription : dailyBoundPack ≥ 0, passXpBonus entre 0 et 1, featuredChoice ≥ 1',
      );
    console.log(`Abonnement simulé : ${JSON.stringify(sub)}\n`);
    const opts = {
      days,
      players: int(values.players, 'players'),
      seed: int(values.seed, 'seed'),
      checkpoints,
    };
    const pct = (n: number) => `${Math.round(n * 1000) / 10} %`;
    const d = (v: number | null | undefined) => (v == null ? '—' : `J${v}`);
    const rows: string[][] = [];
    for (const p of profiles) {
      const base = simulateRuns(p, world, eco, opts);
      const subRuns = simulateRuns(p, world, eco, { ...opts, subscription: sub });
      const [a, b] = [summarizeRuns(p, base, opts), summarizeRuns(p, subRuns, opts)];
      const seasons = world.seasons ? a.seasons.length : 0;
      const gaps = Array.from({ length: seasons }, (_, i) => seasonRankGap(subRuns, base, i));
      const gap = seasons ? gaps.reduce((x, y) => x + y, 0) / seasons : 0;
      for (const [label, s] of [
        ['sans', a],
        ['abonné', b],
      ] as const) {
        const first = s.seasons[0];
        rows.push([
          `${p.name} ${label}`,
          pct(s.classicCompletion),
          String(Math.round(s.boundShardsPerYear)),
          String(Math.round(s.shopPacksPerYear * 10) / 10),
          first ? `${pct(first.finishedShare)} ${d(first.finishedDay.median)}` : '—',
          first ? String(first.passTier) : '—',
          first ? d(first.passFinishedDay) : '—',
          label === 'abonné' ? `${gap >= 0 ? '+' : ''}${(gap * 100).toFixed(1)} pts` : '',
        ]);
      }
    }
    const head = [
      'profil',
      'classeur',
      'éclats liés/an',
      'boutique/an',
      'set S1 (fini, jour méd.)',
      'passe',
      'passe fini',
      'écart classement',
    ];
    const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)) + 2);
    const line = (r: string[]) =>
      r.map((c, i) => (i ? c.padStart(widths[i]!) : c.padEnd(widths[i]!))).join('');
    console.log(line(head));
    for (const r of rows) console.log(line(r));
    console.log(
      "\nÉcart de classement : P(l'abonné passe devant) − P(derrière), moyenne des saisons ; 0 = neutre.",
    );
    process.exitCode = 0;
  } else {
    const summaries: ProfileSummary[] = profiles.map((p) =>
      simulateProfile(p, world, eco, {
        days,
        players: int(values.players, 'players'),
        seed: int(values.seed, 'seed'),
        checkpoints,
      }),
    );

    const pad = (s: string | number, n: number) => String(s).padStart(n);
    console.log('Éclats en réserve (médiane)');
    console.log(`  ${'profil'.padEnd(12)}${checkpoints.map((d) => pad(`J${d}`, 8)).join('')}`);
    for (const s of summaries) {
      console.log(
        `  ${s.profile.padEnd(12)}${checkpoints.map((d) => pad(Math.round(s.shardsAt[d]!), 8)).join('')}`,
      );
    }
    if (world.seasons) {
      const seasonsPlayed = days / world.seasonDays;
      const perSeason = (s: ProfileSummary) =>
        (
          Math.round(((s.forgedPerYear.hof * days) / 364 / seasonsPlayed) * 100) / 100
        ).toLocaleString('fr-FR');
      console.log(
        `\nForge : Hall of Fame par joueur et par saison (cible 0,3 à 0,6) : ${summaries.map((s) => `${s.profile} ${perSeason(s)}`).join(' · ')}`,
      );
    }
    console.log('\nPar an (médiane)');
    console.log(
      `  ${'profil'.padEnd(12)}${pad('boutique', 10)}${pad('Pixels', 8)}${pad('forge HoF', 11)}${pad('Boss fin.', 11)}${pad('Boss', 6)}${pad('pack de base possédé', 22)}`,
    );
    for (const s of summaries) {
      const y = (n: number) => (Math.round(n * 10) / 10).toLocaleString('fr-FR');
      console.log(
        `  ${s.profile.padEnd(12)}${pad(y(s.shopPacksPerYear), 10)}${pad(y(s.pixelPacksPerYear), 8)}${pad(y(s.forgedPerYear.hof), 11)}${pad(y(s.forgedPerYear.final), 11)}${pad(y(s.forgedPerYear.boss), 6)}${pad(`${Math.round(s.classicCompletion * 100)} %`, 22)}`,
      );
    }
    if (world.seasons) {
      console.log('\nSet de saison (première saison)');
      console.log(
        `  ${'profil'.padEnd(12)}${pad('finit', 8)}${pad('jour 10 % / médiane / 90 %', 30)}${pad('complétion', 12)}${pad('passe', 8)}${pad('passe fini', 14)}${pad('packs perdus', 14)}`,
      );
      for (const s of summaries) {
        const first = s.seasons[0];
        if (!first) continue;
        const d = (v: number | null) => (v === null ? '—' : `J${v}`);
        console.log(
          `  ${s.profile.padEnd(12)}${pad(`${Math.round(first.finishedShare * 100)} %`, 8)}${pad(`${d(first.finishedDay.p10)} / ${d(first.finishedDay.median)} / ${d(first.finishedDay.p90)}`, 30)}${pad(`${Math.round(first.completion * 100)} %`, 12)}${pad(first.passTier, 8)}${pad(first.passFinishedDay ? `${Math.round(first.passFinishedShare * 100)} % J${first.passFinishedDay}` : '—', 14)}${pad(`${Math.round(first.lostShare * 100)} %`, 14)}`,
        );
      }
    }
  }
} finally {
  await pool.end();
}

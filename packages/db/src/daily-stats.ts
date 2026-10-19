import { sql } from 'drizzle-orm';
import { addParisDays, parisDayKey, startOfParisDay } from '@pixpedia/shared';
import type { Db } from './client';
import type { Settings } from './settings';

/**
 * Indicateurs de pilotage (§26.12), calculés chaque nuit (job `daily-stats`) pour la veille et
 * rangés dans `daily_stats` (une ligne par jour et par mesure). Les rétentions sont rangées au
 * jour de la cohorte (inscrits ce jour-là, revenus ouvrir un pack 1, 7 ou 30 jours après).
 */
export const DAILY_METRICS = {
  active_players: 'Joueurs actifs (pack ouvert)',
  new_accounts: 'Nouveaux comptes',
  packs_opened: 'Packs ouverts',
  retention_d1: 'Rétention J1 (%)',
  retention_d7: 'Rétention J7 (%)',
  retention_d30: 'Rétention J30 (%)',
  first_boss_days: 'Jours avant le 1er Boss (médiane)',
  first_set_days: 'Jours avant le 1er set terminé (médiane)',
  known_per_pack: 'Cartes « connues » par pack classique',
  shards_median_j90: 'Éclats médians à J90',
  hof_crafts_per_player: 'Fabrications HoF par participant (saison)',
  pass_done_pct: 'Passe fini (participants, %)',
  set_done_pct: 'Set de saison fini (participants, %)',
  season_packs_lost_pct: 'Packs de saison perdus à minuit (%)',
} as const;
export type DailyMetric = keyof typeof DAILY_METRICS;

/** Cibles de départ (§26.12) : [min, max] ; `null` = pas de borne. */
export const DAILY_TARGETS: Partial<Record<DailyMetric, [number | null, number | null]>> = {
  retention_d1: [40, null],
  retention_d7: [20, null],
  retention_d30: [10, null],
  first_boss_days: [null, 1],
  first_set_days: [null, 21],
  known_per_pack: [2.5, null],
  shards_median_j90: [100, 2000],
  hof_crafts_per_player: [0.3, 0.6],
  pass_done_pct: [60, 80],
  set_done_pct: [50, 70],
  season_packs_lost_pct: [null, 40],
};

async function put(db: Db, day: string, metric: DailyMetric, value: number | null, now: Date) {
  await db.execute(sql`
    insert into daily_stats (day, metric, value, computed_at)
    values (${day}::date, ${metric}, ${value}, ${now})
    on conflict (day, metric) do update set value = excluded.value, computed_at = excluded.computed_at
  `);
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Calcule les indicateurs du jour `day` (clé de Paris « 2026-10-19 »). Idempotent. */
export async function computeDailyStats(db: Db, settings: Settings, day: string, now: Date) {
  const start = startOfParisDay(new Date(`${day}T12:00:00Z`));
  const end = addParisDays(start, 1);
  const out: Partial<Record<DailyMetric, number | null>> = {};

  const { rows: base } = await db.execute<{ active: number; created: number; packs: number }>(sql`
    select
      (select count(distinct user_id)::int from pack_openings where opened_at >= ${start} and opened_at < ${end}) as active,
      (select count(*)::int from users where created_at >= ${start} and created_at < ${end}) as created,
      (select count(*)::int from pack_openings where opened_at >= ${start} and opened_at < ${end}) as packs
  `);
  out.active_players = base[0]!.active;
  out.new_accounts = base[0]!.created;
  out.packs_opened = base[0]!.packs;

  // Rétention : cohorte inscrite k jours avant, revenue ouvrir un pack ce jour-là.
  for (const k of [1, 7, 30] as const) {
    const cStart = addParisDays(start, -k);
    const cEnd = addParisDays(cStart, 1);
    const { rows } = await db.execute<{ cohort: number; back: number }>(sql`
      select count(*)::int as cohort,
        count(*) filter (where exists (select 1 from pack_openings o where o.user_id = u.id
          and o.opened_at >= ${start} and o.opened_at < ${end}))::int as back
      from users u where u.created_at >= ${cStart} and u.created_at < ${cEnd}
    `);
    const r = rows[0]!;
    await put(
      db,
      parisDayKey(cStart),
      `retention_d${k}`,
      r.cohort ? (r.back / r.cohort) * 100 : null,
      now,
    );
  }

  const { rows: boss } = await db.execute<{ median: number | null }>(sql`
    select percentile_cont(0.5) within group (order by d) as median from (
      select extract(epoch from (min(uc.first_obtained_at) - u.created_at)) / 86400 as d
      from users u join user_cards uc on uc.user_id = u.id join cards c on c.id = uc.card_id
      where u.created_at >= ${addParisDays(start, -29)} and u.created_at < ${end}
        and c.rarity in ('boss', 'final', 'hof') and uc.season_id is null
      group by u.id, u.created_at) x
  `);
  out.first_boss_days = num(boss[0]?.median);

  const { rows: set } = await db.execute<{ median: number | null }>(sql`
    select percentile_cont(0.5) within group (order by extract(epoch from (a.achieved_at - u.created_at)) / 86400) as median
    from user_achievements a join users u on u.id = a.user_id
    where a.metric = 'setsDone' and a.tier = 1 and u.created_at >= ${addParisDays(start, -89)}
  `);
  out.first_set_days = num(set[0]?.median);

  const { rows: known } = await db.execute<{ avg: number | null }>(sql`
    select avg(k) as avg from (
      select (select count(*) from jsonb_array_elements(o.cards) c join games g on g.id = (c->>'gameId')::int
              where g.is_known) as k
      from pack_openings o join pack_types t on t.id = o.pack_type_id
      where t.code = 'standard' and o.opened_at >= ${start} and o.opened_at < ${end}) x
  `);
  out.known_per_pack = num(known[0]?.avg);

  const { rows: shards } = await db.execute<{ median: number | null }>(sql`
    select percentile_cont(0.5) within group (order by shards) as median from users
    where created_at <= ${addParisDays(end, -90)} and banned_at is null
  `);
  out.shards_median_j90 = num(shards[0]?.median);

  // Saison en cours (ce jour-là) : participants, passe, set, fabrications, packs perdus.
  const { rows: season } = await db.execute<{ id: number }>(sql`
    select id from seasons where starts_at < ${end} and (ends_at is null or ends_at > ${start})
      and status in ('scheduled', 'active', 'transition', 'ended') order by starts_at desc limit 1
  `);
  if (season[0]) {
    const eco = await settings.economy(season[0].id);
    const tiers = eco['pass.tiers'];
    const perDay = eco['seasonPack.hours'].length;
    const { rows: s } = await db.execute<{
      participants: number;
      pass: number;
      set: number;
      crafts: number;
    }>(sql`
      select count(*)::int as participants,
        count(*) filter (where tier >= ${tiers})::int as pass,
        count(*) filter (where completed_at is not null)::int as set,
        (select count(*)::int from user_cards uc join cards c on c.id = uc.card_id
           where uc.forged and c.rarity = 'hof' and uc.user_id in
             (select user_id from user_seasons where season_id = ${season[0].id} and participant_number is not null)) as crafts
      from user_seasons where season_id = ${season[0].id} and participant_number is not null
    `);
    const p = s[0]!;
    out.pass_done_pct = p.participants ? (p.pass / p.participants) * 100 : null;
    out.set_done_pct = p.participants ? (p.set / p.participants) * 100 : null;
    out.hof_crafts_per_player = p.participants ? p.crafts / p.participants : null;
    const { rows: lost } = await db.execute<{ players: number; opened: number }>(sql`
      select count(*)::int as players, coalesce(sum(least(opened, ${perDay})), 0)::int as opened
      from season_packs_daily where season_id = ${season[0].id} and day = ${day}::date and opened > 0
    `);
    const l = lost[0]!;
    out.season_packs_lost_pct =
      l.players && perDay ? ((l.players * perDay - l.opened) / (l.players * perDay)) * 100 : null;
  }

  for (const [metric, value] of Object.entries(out)) {
    await put(db, day, metric as DailyMetric, value ?? null, now);
  }
  return out;
}

/** Les `days` derniers jours complets (la veille d'abord), pour le job et le recalcul. */
export async function computeRecentStats(db: Db, settings: Settings, now: Date, days = 3) {
  const today = startOfParisDay(now);
  for (let i = days; i >= 1; i--) {
    await computeDailyStats(db, settings, parisDayKey(addParisDays(today, -i)), now);
  }
  return { days };
}

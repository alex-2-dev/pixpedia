import { trackCommunity } from './events';
import { trackClan } from './clans';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { currencyLedger, userMissions, users, type Db } from '@pixpedia/db';
import {
  MISSIONS_BY_CODE,
  discoveryMission,
  parisDayKey,
  parisDaysBetween,
  parisWeekKey,
  pickMissions,
  type MissionEvent,
  type MissionPeriod,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import type { EconomyRules } from './economy';
import { addSeasonXp } from './season';
import { addAccountXp } from './quests';
import { adRerollsToday } from './ad-rewards';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Missions (spec §26.9, §26.10) : attribuées à la première occasion de la période (jour ou
 * semaine de Paris), avancées par les événements du jeu, récompense versée à la réussite dans
 * la même transaction que l'action qui la termine. Rien quand l'économie est coupée.
 */

interface Period {
  period: MissionPeriod;
  key: string;
}

function periods(now: Date): Period[] {
  return [
    { period: 'day', key: parisDayKey(now) },
    { period: 'week', key: parisWeekKey(now) },
    { period: 'discovery', key: parisDayKey(now) },
  ];
}

/** Missions proposées : celles de la saison en cours (planificateur), sinon le réglage global. */
function missionPool(rules: EconomyRules) {
  return rules.season?.playing ? rules.season.eco['missions.pool'] : rules.config['missions.pool'];
}

function reward(rules: EconomyRules, period: MissionPeriod): number {
  return period === 'day'
    ? rules.config['missions.daily'].shards
    : period === 'week'
      ? rules.config['missions.weekly'].shards
      : rules.config['missions.discovery'].shards;
}

/** Crée les missions de la période en cours qui n'existent pas encore. */
export async function ensureMissions(
  tx: Tx | Db,
  userId: number,
  rules: EconomyRules,
  now: Date,
): Promise<void> {
  if (!rules.enabled) return;
  const [p, w, d] = periods(now) as [Period, Period, Period];
  const { rows } = await tx.execute<{ period: MissionPeriod; n: number }>(sql`
    select period, count(*)::int as n from user_missions
    where user_id = ${userId}
      and ((period = 'day' and period_key = ${p.key}) or (period = 'week' and period_key = ${w.key})
        or (period = 'discovery' and period_key = ${d.key}))
    group by period
  `);
  const has = new Map(rows.map((r) => [r.period, r.n]));
  const values: (typeof userMissions.$inferInsert)[] = [];
  const add = (period: Period, codes: { code: string; target: number }[]) =>
    codes.forEach((m, slot) =>
      values.push({
        userId,
        period: period.period,
        periodKey: period.key,
        slot,
        code: m.code,
        target: m.target,
        rewardShards: reward(rules, period.period),
      }),
    );
  if (!has.get('day')) {
    add(
      p,
      pickMissions(
        'day',
        rules.config['missions.daily'].count,
        `${userId}:${p.key}`,
        rules.flags,
        [],
        missionPool(rules),
      ),
    );
  }
  if (!has.get('week')) {
    add(
      w,
      pickMissions(
        'week',
        rules.config['missions.weekly'].count,
        `${userId}:${w.key}`,
        rules.flags,
        [],
        missionPool(rules),
      ),
    );
  }
  if (!has.get('discovery')) {
    const [user] = await tx
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId));
    const mission = user ? discoveryMission(parisDaysBetween(user.createdAt, now)) : null;
    if (mission) add(d, [mission]);
  }
  if (values.length) await tx.insert(userMissions).values(values).onConflictDoNothing();
}

/** Fait avancer les missions en cours ; verse la récompense de celles qui se terminent. */
export async function trackMissions(
  tx: Tx,
  userId: number,
  events: MissionEvent[],
  rules: EconomyRules,
  now: Date,
): Promise<string[]> {
  // Objectifs de clan : indépendants du lot Économie (seul le lot Communauté compte).
  await trackClan(tx, rules.clans, userId, events, now);
  // Objectif collectif des événements communautaires (lot 7).
  if (rules.flags.FEATURE_EVENTS) await trackCommunity(tx, userId, events, now);
  if (!rules.enabled || !events.length) return [];
  await ensureMissions(tx, userId, rules, now);
  const [p, w, d] = periods(now) as [Period, Period, Period];
  const open = await tx
    .select()
    .from(userMissions)
    .where(
      and(
        eq(userMissions.userId, userId),
        isNull(userMissions.completedAt),
        sql`((${userMissions.period} = 'day' and ${userMissions.periodKey} = ${p.key})
          or (${userMissions.period} = 'week' and ${userMissions.periodKey} = ${w.key})
          or (${userMissions.period} = 'discovery' and ${userMissions.periodKey} = ${d.key}))`,
      ),
    )
    .for('update');
  const completed: string[] = [];
  let gained = 0;
  let xp = 0;
  let accountXp = 0;
  const accountRules = rules.config['account.xp'];
  for (const m of open) {
    const def = MISSIONS_BY_CODE.get(m.code);
    if (!def) continue;
    const inc = events.reduce((a, e) => a + def.progress(e), 0);
    if (inc <= 0) continue;
    const progress = Math.min(m.target, m.progress + inc);
    const done = progress >= m.target;
    await tx
      .update(userMissions)
      .set({ progress, completedAt: done ? now : null })
      .where(eq(userMissions.id, m.id));
    if (done) {
      completed.push(m.code);
      gained += m.rewardShards;
      // XP de compte (retours D3).
      accountXp +=
        m.period === 'week'
          ? accountRules.weeklyMission
          : m.period === 'day'
            ? accountRules.dailyMission
            : accountRules.discoveryMission;
      // XP du passe (§26.8) : 10 par mission du jour, 40 par mission de la semaine.
      if (rules.season) {
        const passXp = rules.season.eco['pass.xp'];
        xp +=
          m.period === 'week' ? passXp.weeklyMission : m.period === 'day' ? passXp.dailyMission : 0;
      }
      await tx.insert(currencyLedger).values({
        userId,
        currency: 'shards',
        delta: m.rewardShards,
        reason: 'mission',
        refId: m.id,
      });
    }
  }
  if (gained) {
    await tx
      .update(users)
      .set({ shards: sql`${users.shards} + ${gained}` })
      .where(eq(users.id, userId));
  }
  await addAccountXp(tx, userId, accountXp);
  await addSeasonXp(tx, userId, rules.season, xp, now);
  return completed;
}

/** Événement hors transaction (set ou boutique regardés) : sa propre petite transaction. */
export async function trackMissionsNow(
  db: Db,
  userId: number,
  events: MissionEvent[],
  rules: EconomyRules,
  now: Date,
): Promise<void> {
  if (!rules.enabled) return;
  await db.transaction((tx) => trackMissions(tx, userId, events, rules, now));
}

export interface MissionView {
  id: number;
  period: MissionPeriod;
  code: string;
  label: string;
  progress: number;
  target: number;
  rewardShards: number;
  completed: boolean;
  /** Mission du jour pas encore réussie, et remplacement du jour pas encore utilisé. */
  canReroll: boolean;
}

export async function listMissions(
  db: Db,
  userId: number,
  rules: EconomyRules,
  now: Date,
): Promise<MissionView[]> {
  await ensureMissions(db, userId, rules, now);
  const [p, w, d] = periods(now) as [Period, Period, Period];
  const rows = await db
    .select()
    .from(userMissions)
    .where(
      and(
        eq(userMissions.userId, userId),
        sql`((${userMissions.period} = 'day' and ${userMissions.periodKey} = ${p.key})
          or (${userMissions.period} = 'week' and ${userMissions.periodKey} = ${w.key})
          or (${userMissions.period} = 'discovery' and ${userMissions.periodKey} = ${d.key}))`,
      ),
    )
    .orderBy(userMissions.period, userMissions.slot);
  const rerollsLeft =
    rules.config['missions.daily'].rerolls +
    (await adRerollsToday(db, userId, p.key)) -
    rows.filter((r) => r.period === 'day' && r.rerolled).length;
  const order: Record<MissionPeriod, number> = { discovery: 0, day: 1, week: 2 };
  return rows
    .map((r) => ({
      id: r.id,
      period: r.period as MissionPeriod,
      code: r.code,
      label: MISSIONS_BY_CODE.get(r.code)?.label ?? r.code,
      progress: r.progress,
      target: r.target,
      rewardShards: r.rewardShards,
      completed: r.completedAt !== null,
      canReroll: r.period === 'day' && r.completedAt === null && !r.rerolled && rerollsLeft > 0,
    }))
    .sort((a, b) => order[a.period] - order[b.period]);
}

/**
 * Remplace une mission du jour pas encore réussie : `missions.daily.rerolls` par jour, plus une
 * par pub récompensée regardée (27/11). Une mission n'est remplacée qu'une fois (sinon remplacer
 * toujours la même ne décompterait rien).
 */
export async function rerollMission(
  db: Db,
  userId: number,
  missionId: number,
  rules: EconomyRules,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    const dayKey = parisDayKey(now);
    const today = await tx
      .select()
      .from(userMissions)
      .where(
        and(
          eq(userMissions.userId, userId),
          eq(userMissions.period, 'day'),
          eq(userMissions.periodKey, dayKey),
        ),
      )
      .for('update');
    const mission = today.find((m) => m.id === missionId);
    if (!mission) throw new ApiError(404, 'mission_not_found');
    if (mission.completedAt) throw new ApiError(409, 'mission_completed');
    const used = today.filter((m) => m.rerolled).length;
    const allowed =
      rules.config['missions.daily'].rerolls + (await adRerollsToday(tx, userId, dayKey));
    if (mission.rerolled || used >= allowed) throw new ApiError(409, 'reroll_used');
    const [next] = pickMissions(
      'day',
      1,
      // 1re relance : graine d'avant (mêmes missions qu'hier pour les mêmes joueurs).
      `${userId}:${dayKey}:reroll${used ? `:${used}` : ''}`,
      rules.flags,
      today.map((m) => m.code),
      missionPool(rules),
    );
    if (!next) throw new ApiError(409, 'reroll_used');
    await tx
      .update(userMissions)
      .set({ code: next.code, target: next.target, progress: 0, rerolled: true })
      .where(and(eq(userMissions.id, missionId), inArray(userMissions.period, ['day'])));
  });
}

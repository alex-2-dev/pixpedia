import { z } from 'zod';

/**
 * Série de connexion (rétention, 01/11, `FEATURE_LOGIN_STREAK`) : jours de connexion d'affilée
 * (heure de Paris). Un jour manqué est pardonné une fois par tranche de 7 jours de série, pour
 * ne pas tout perdre sur un oubli. Les cadeaux reviennent en cycle (`cycle` jours).
 */
export const streakRulesSchema = z
  .object({
    cycle: z.number().int().min(7).max(60),
    rewards: z
      .array(
        z
          .object({
            day: z.number().int().min(1).max(60),
            shards: z.number().int().min(0).max(1000),
            seasonPacks: z.number().int().min(0).max(10),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export type StreakRules = z.infer<typeof streakRulesSchema>;

export const STREAK_DEFAULTS: StreakRules = {
  cycle: 30,
  rewards: [
    { day: 3, shards: 20, seasonPacks: 0 },
    { day: 7, shards: 0, seasonPacks: 1 },
    { day: 10, shards: 30, seasonPacks: 0 },
    { day: 14, shards: 0, seasonPacks: 1 },
    { day: 21, shards: 50, seasonPacks: 1 },
    { day: 30, shards: 100, seasonPacks: 2 },
  ],
};

/** Jour (« 2026-11-01 ») décalé de `n` jours. */
function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Longueur de la série qui finit `today` (inclus), d'après les jours de connexion. Un trou
 * d'un seul jour est sauté s'il n'y en a pas eu d'autre dans les 7 jours de série suivants.
 */
export function loginStreak(days: Iterable<string>, today: string): number {
  const set = new Set(days);
  if (!set.has(today)) return 0;
  let streak = 0;
  let day = today;
  let sinceGrace = Infinity;
  for (let guard = 0; guard < 400; guard++) {
    if (set.has(day)) {
      streak++;
      sinceGrace++;
      day = shiftDay(day, -1);
      continue;
    }
    // Jour manqué : pardonné si la veille est là et pas d'autre pardon depuis 7 jours.
    if (sinceGrace >= 7 && set.has(shiftDay(day, -1))) {
      sinceGrace = 0;
      day = shiftDay(day, -1);
      continue;
    }
    break;
  }
  return streak;
}

/** Cadeau du jour de série `streak` (cycle de `cycle` jours), et le prochain à venir. */
export function streakReward(rules: StreakRules, streak: number) {
  if (streak < 1) return { today: null, next: rules.rewards[0] ?? null, inDays: null };
  const pos = ((streak - 1) % rules.cycle) + 1;
  const today = rules.rewards.find((r) => r.day === pos) ?? null;
  const next = rules.rewards.find((r) => r.day > pos) ?? rules.rewards[0] ?? null;
  const inDays = next ? (next.day > pos ? next.day - pos : rules.cycle - pos + next.day) : null;
  return { today, next, inDays };
}

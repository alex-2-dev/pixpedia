/**
 * Horloge du jeu : tout le calendrier (packs de saison à 0 h, 6 h, 12 h, 18 h, minuit, semaine
 * du lundi, bascule de saison) se calcule à l'heure de Paris, changements d'heure compris, quel
 * que soit le fuseau du serveur ou du conteneur.
 *
 * En dev et dans le bac à sable, `SEASON_TIME_SCALE` accélère le temps : à l'échelle 60, une
 * heure de jeu passe en une minute. L'API et le worker partagent la même origine
 * (`SEASON_CLOCK_ORIGIN`) pour rester d'accord sur l'heure du jeu sans rien stocker.
 */

export const GAME_TIME_ZONE = 'Europe/Paris';

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: GAME_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
});

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export interface ParisParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 1 = lundi … 7 = dimanche. */
  weekday: number;
}

export function parisParts(date: Date): ParisParts {
  const p = Object.fromEntries(formatter.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: WEEKDAYS[p.weekday!]!,
  };
}

/** Décalage de Paris par rapport à UTC à cet instant (ms) : 1 h l'hiver, 2 h l'été. */
function parisOffsetMs(date: Date): number {
  const p = parisParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Instant correspondant à une heure de Paris. Une heure qui n'existe pas (2 h 30 le jour du
 * passage à l'heure d'été) est décalée vers l'avant ; une heure doublée (octobre) prend la
 * première occurrence.
 */
export function fromParis(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let t = wall - parisOffsetMs(new Date(wall));
  t = wall - parisOffsetMs(new Date(t));
  return new Date(t);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** « 2026-10-15 » : jour de Paris (clé des stocks quotidiens). */
export function parisDayKey(date: Date): string {
  const p = parisParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Minuit (heure de Paris) du jour de `date`. */
export function startOfParisDay(date: Date): Date {
  const p = parisParts(date);
  return fromParis(p.year, p.month, p.day);
}

/** Minuit du jour suivant (fin du stock quotidien), 23 h ou 25 h plus tard aux changements d'heure. */
export function nextParisMidnight(date: Date): Date {
  const p = parisParts(date);
  // Date.UTC normalise le 32 du mois en 1er du mois suivant.
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return fromParis(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/** Même heure de Paris, `days` jours de calendrier plus tard (23 h ou 25 h aux changements d'heure). */
export function addParisDays(date: Date, days: number): Date {
  const p = parisParts(date);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return fromParis(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), p.hour, p.minute);
}

/** Nombre de jours de Paris entre deux instants (0 = même jour), changements d'heure compris. */
export function parisDaysBetween(from: Date, to: Date): number {
  const a = parisParts(from);
  const b = parisParts(to);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
}

/** Lundi 0 h (heure de Paris) de la semaine de `date` : remise à zéro des plafonds hebdomadaires. */
export function startOfParisWeek(date: Date): Date {
  const p = parisParts(date);
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - (p.weekday - 1)));
  return fromParis(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate());
}

/** Clé de la semaine (jour de Paris de son lundi). */
export function parisWeekKey(date: Date): string {
  return parisDayKey(startOfParisWeek(date));
}

/**
 * Créneaux du jour déjà passés à `date` (packs de saison arrivés depuis minuit) et prochain
 * créneau (aujourd'hui, ou le premier de demain).
 */
export function parisSlots(date: Date, hours: readonly number[]): { passed: number; next: Date } {
  const sorted = [...hours].sort((a, b) => a - b);
  const p = parisParts(date);
  const today = sorted.map((h) => fromParis(p.year, p.month, p.day, h));
  const passed = today.filter((t) => t.getTime() <= date.getTime()).length;
  if (passed < today.length) return { passed, next: today[passed]! };
  const tomorrow = parisParts(nextParisMidnight(date));
  return { passed, next: fromParis(tomorrow.year, tomorrow.month, tomorrow.day, sorted[0]) };
}

/* ---------- Temps accéléré (dev et bac à sable) ---------- */

export interface TimeScale {
  /** 1 = temps réel. */
  scale: number;
  /** Instant réel où l'horloge du jeu et l'horloge réelle coïncident. */
  originMs: number;
}

/**
 * Lit `SEASON_TIME_SCALE` et `SEASON_CLOCK_ORIGIN`. Toujours 1 en production : l'accélération
 * ne sert qu'aux tests. Sans origine, minuit (heure de Paris) du jour réel, la même pour l'API
 * et le worker.
 */
export function parseTimeScale(
  env: { SEASON_TIME_SCALE?: string; SEASON_CLOCK_ORIGIN?: string; NODE_ENV?: string },
  realNow: Date = new Date(),
): TimeScale {
  const scale = Number(env.SEASON_TIME_SCALE ?? 1);
  if (env.NODE_ENV === 'production' || !Number.isFinite(scale) || scale <= 1) {
    return { scale: 1, originMs: realNow.getTime() };
  }
  const origin = env.SEASON_CLOCK_ORIGIN ? Date.parse(env.SEASON_CLOCK_ORIGIN) : NaN;
  return {
    scale,
    originMs: Number.isNaN(origin) ? startOfParisDay(realNow).getTime() : origin,
  };
}

/** Heure du jeu pour un instant réel. */
export function gameTime(realMs: number, ts: TimeScale): Date {
  return new Date(ts.originMs + (realMs - ts.originMs) * ts.scale);
}

/** Horloge du jeu prête à l'emploi (`deps.now` de l'API, contexte des jobs du worker). */
export function createGameClock(ts: TimeScale): () => Date {
  return () => gameTime(Date.now(), ts);
}

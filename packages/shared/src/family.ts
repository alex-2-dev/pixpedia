import { FAMILY_ADVANTAGE_MULTIPLIER, FAMILY_BEATS, type Family } from './constants';

/**
 * Correspondance genre IGDB (par slug, stable entre environnements) → famille.
 * Les genres absents (ex. « indie ») sont ignorés. Voir docs/decisions.md.
 */
export const GENRE_FAMILY: Readonly<Record<string, Family>> = {
  fighting: 'action',
  'hack-and-slash-beat-em-up': 'action',
  arcade: 'action',
  pinball: 'action',
  platform: 'action',
  music: 'action',

  'real-time-strategy-rts': 'strategie',
  strategy: 'strategie',
  'turn-based-strategy-tbs': 'strategie',
  tactical: 'strategie',
  moba: 'strategie',
  simulator: 'strategie',

  puzzle: 'reflexion',
  'quiz-trivia': 'reflexion',
  'card-and-board-game': 'reflexion',

  shooter: 'tir',

  racing: 'course',
  sport: 'course',

  'role-playing-rpg': 'rpg',
  adventure: 'rpg',
  'point-and-click': 'rpg',
  'visual-novel': 'rpg',
};

/**
 * Ordre de départage quand deux familles ont autant de genres : la famille la plus petite
 * d'abord. Un jeu sur trois est à égalité (souvent « aventure » + un autre genre) ; avec RPG en
 * premier, RPG & Aventure prenait la moitié des jeux connus (lot 1, docs/decisions.md).
 */
const TIEBREAK: readonly Family[] = ['reflexion', 'course', 'tir', 'action', 'strategie', 'rpg'];

export const DEFAULT_FAMILY: Family = 'action';

/** Famille majoritaire parmi les genres du jeu, avec départage fixe, Action par défaut. */
export function familyFromGenres(genreSlugs: readonly string[]): Family {
  const counted = genreSlugs;
  const counts = new Map<Family, number>();
  for (const slug of counted) {
    const family = GENRE_FAMILY[slug];
    if (family) counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  let best: Family = DEFAULT_FAMILY;
  let bestCount = 0;
  for (const family of TIEBREAK) {
    const count = counts.get(family) ?? 0;
    if (count > bestCount) {
      best = family;
      bestCount = count;
    }
  }
  return best;
}

/** Multiplicateur de dégâts de `attacker` contre `defender` (1,2 si avantage, sinon 1). */
export function familyDamageMultiplier(attacker: Family, defender: Family): number {
  return FAMILY_BEATS[attacker] === defender ? FAMILY_ADVANTAGE_MULTIPLIER : 1;
}

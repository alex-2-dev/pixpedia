import { maxRarity, rarityRank, type Rarity } from './constants';
import { DEFAULT_CONFIDENCE, catalogueMean, weightedRating } from './prestige';

/**
 * Rareté v2 (spec §5.2 et §26.4, décisions du 15/10/2026) : une carte est rare si son jeu est à
 * la fois **bon** (note fiabilisée) et **connu** (votes et popularité IGDB), comparé aux jeux
 * de **son année** (groupes d'années avant 1990). Calculée à chaque série, figée à la S1.
 *
 * - Jeu « connu » : assez de votes, ou assez populaire, et une description. Seuls les jeux
 *   connus sortent du pack de base ; les autres restent des cartes Starter (sets, boutique).
 * - Notoriété (0 à 1) : moitié votes (échelle log), moitié popularité (échelle log).
 * - Paliers en part des jeux connus du groupe, avec un nombre de votes minimum : un jeu qui ne
 *   l'atteint pas descend au palier qu'il atteint.
 */

export interface RarityTier {
  rarity: Exclude<Rarity, 'starter' | 'bonus'>;
  /** Part des jeux connus du groupe d'années, ex. 0.01 = 1 %. */
  share: number;
  /** Places garanties par groupe (si les votes le permettent). */
  minPerGroup: number;
  /** Votes minimum pour ce palier. */
  minVotes: number;
}

export interface PopularityWeights {
  played: number;
  wantToPlay: number;
  visits: number;
  playing: number;
}

/** Réglages enregistrés dans `series.rarity_params` (versionnés avec la série). */
export interface RarityParams {
  version: 2;
  /** Seuil de confiance `m` de la note fiabilisée. */
  confidence: number;
  popularityWeights: PopularityWeights;
  known: { minVotes: number; minPopularity: number };
  /** Notoriété : part des votes (le reste vient de la popularité), votes au maximum de l'échelle. */
  notoriety: { votesWeight: number; votesCap: number };
  /** Une année par groupe à partir de `yearlyFrom` ; avant, des groupes fixes. */
  groups: { yearlyFrom: number; early: { from: number | null; to: number }[] };
  tiers: RarityTier[];
  /** Part des jeux connus en Bonus (après les paliers) ; le reste des connus est Starter. */
  bonusShare: number;
}

export const DEFAULT_RARITY_PARAMS: RarityParams = {
  version: 2,
  confidence: DEFAULT_CONFIDENCE,
  popularityWeights: { played: 0.5, wantToPlay: 0.25, visits: 0.15, playing: 0.1 },
  known: { minVotes: 20, minPopularity: 55 },
  notoriety: { votesWeight: 0.5, votesCap: 6000 },
  groups: {
    yearlyFrom: 1990,
    early: [
      { from: null, to: 1984 },
      { from: 1985, to: 1989 },
    ],
  },
  tiers: [
    { rarity: 'hof', share: 0.01, minPerGroup: 3, minVotes: 120 },
    { rarity: 'final', share: 0.03, minPerGroup: 0, minVotes: 60 },
    { rarity: 'boss', share: 0.06, minPerGroup: 0, minVotes: 30 },
    { rarity: 'combo', share: 0.145, minPerGroup: 0, minVotes: 15 },
  ],
  bonusShare: 0.375,
};

export interface Popularity {
  played: number | null;
  wantToPlay: number | null;
  visits: number | null;
  playing: number | null;
}

export interface RarityInput {
  id: number;
  year: number;
  /** `total_rating`, `null` si non noté. */
  rating: number | null;
  votes: number;
  popularity: Popularity;
  hasSummary: boolean;
  /**
   * Jeu récent (hors des packs avant 6 mois et 10 notes) : sa popularité de lancement n'est pas
   * fiable. Il ne prend pas de place aux autres jeux de son année et reste Combo au maximum.
   */
  provisional?: boolean;
}

/** Plafond de la rareté provisoire d'un jeu récent. */
export const PROVISIONAL_MAX_RARITY: Rarity = 'combo';

export interface RarityResult {
  rarity: Rarity;
  /** Score de prestige au moment du calcul (`cards.score_at_print`). */
  score: number;
  isKnown: boolean;
  /** Popularité en rang, 0 à 100 (critère « connu »). */
  popularityRank: number;
}

const KINDS = ['played', 'wantToPlay', 'visits', 'playing'] as const;

/** Groupe d'années d'un jeu (clé stable, ex. « 2011 », « 1985-1989 », « -1984 »). */
export function yearGroup(year: number, groups: RarityParams['groups']): string {
  if (year >= groups.yearlyFrom) return String(year);
  for (const g of groups.early) {
    if ((g.from === null || year >= g.from) && year <= g.to) return `${g.from ?? ''}-${g.to}`;
  }
  return `-${groups.yearlyFrom - 1}`;
}

/**
 * Rang en centile (0 à 1) parmi les valeurs non nulles ; 0 pour une valeur nulle ou absente.
 * Les ex æquo ont le même rang.
 */
export function nonZeroPercentRanks(values: readonly (number | null)[]): number[] {
  const present = values
    .map((v, i) => ({ v: v ?? 0, i }))
    .filter((x) => x.v > 0)
    .sort((a, b) => a.v - b.v);
  const out = values.map(() => 0);
  const n = present.length;
  for (let k = 0; k < n; k++) {
    const first = k > 0 && present[k - 1]!.v === present[k]!.v ? out[present[k - 1]!.i]! : null;
    out[present[k]!.i] = first ?? (n > 1 ? k / (n - 1) : 1);
  }
  return out;
}

/**
 * Attribue rareté, score et statut « connu » à chaque jeu (une famille d'éditions = une
 * entrée, votes et popularité déjà additionnés). `overrides` impose une rareté minimale.
 */
export function assignRarities(
  games: readonly RarityInput[],
  params: RarityParams = DEFAULT_RARITY_PARAMS,
  overrides: ReadonlyMap<number, Rarity> = new Map(),
): Map<number, RarityResult> {
  const mean = catalogueMean(
    games.filter((g) => g.rating !== null && g.votes > 0).map((g) => g.rating as number),
  );
  const w = params.popularityWeights;

  // Popularité en rang (critère « connu ») et sur échelle réelle (notoriété).
  const ranks = Object.fromEntries(
    KINDS.map((k) => [k, nonZeroPercentRanks(games.map((g) => g.popularity[k]))]),
  ) as Record<(typeof KINDS)[number], number[]>;
  const maxLog = Object.fromEntries(
    // Pas de Math.max(...tableau) : 200 000 arguments dépassent la pile d'appels.
    KINDS.map((k) => [k, games.reduce((m, g) => Math.max(m, logScale(g.popularity[k])), 1e-9)]),
  ) as Record<(typeof KINDS)[number], number>;
  const votesMaxLog = Math.log1p(params.notoriety.votesCap);

  const result = new Map<number, RarityResult>();
  const groups = new Map<string, { id: number; votes: number; score: number }[]>();
  const provisional = new Map<string, { id: number; votes: number; score: number }[]>();

  games.forEach((g, i) => {
    const popularityRank = 100 * KINDS.reduce((a, k) => a + w[k] * ranks[k][i]!, 0);
    const popularityScale = KINDS.reduce(
      (a, k) => a + w[k] * (logScale(g.popularity[k]) / maxLog[k]),
      0,
    );
    const isKnown =
      g.hasSummary &&
      (g.votes >= params.known.minVotes || popularityRank >= params.known.minPopularity);
    const notoriety =
      params.notoriety.votesWeight * Math.min(1, Math.log1p(g.votes) / votesMaxLog) +
      (1 - params.notoriety.votesWeight) * popularityScale;
    const rating =
      g.rating !== null && g.votes > 0
        ? weightedRating(g.rating, g.votes, mean, params.confidence)
        : mean;
    const score = rating * notoriety;
    result.set(g.id, { rarity: 'starter', score, isKnown, popularityRank });
    if (!isKnown) return;
    const key = yearGroup(g.year, params.groups);
    if (g.provisional) {
      let list = provisional.get(key);
      if (!list) provisional.set(key, (list = []));
      list.push({ id: g.id, votes: g.votes, score });
      return;
    }
    let bucket = groups.get(key);
    if (!bucket) groups.set(key, (bucket = []));
    bucket.push({ id: g.id, votes: g.votes, score });
  });

  for (const [key, bucket] of groups) {
    bucket.sort((a, b) => b.score - a.score || b.votes - a.votes || a.id - b.id);
    const n = bucket.length;
    // Fin (exclue) de chaque palier dans le classement, places garanties comprises.
    let cumulative = 0;
    const ends = params.tiers.map((t) => {
      cumulative += t.share;
      // Arrondi au-dessus : une grande année (2011 : 4,39 places) n'en perd pas une.
      // `1e-9` évite qu'une imprécision de calcul (10,000000001) ajoute une place de trop.
      return Math.max(Math.ceil(n * cumulative - 1e-9), t.minPerGroup);
    });
    const bonusEnd = Math.round(n * (cumulative + params.bonusShare));
    const rarityAt = (pos: number, votes: number): Rarity => {
      const tier = params.tiers.find((t, k) => pos < ends[k]! && votes >= t.minVotes);
      return tier ? tier.rarity : pos < bonusEnd ? 'bonus' : 'starter';
    };
    bucket.forEach((g, pos) => {
      result.get(g.id)!.rarity = rarityAt(pos, g.votes);
    });
    // Jeux récents : place qu'ils auraient dans le classement, sans déplacer personne.
    for (const g of provisional.get(key) ?? []) {
      const pos = bucket.filter((b) => b.score > g.score).length;
      const rarity = rarityAt(pos, g.votes);
      result.get(g.id)!.rarity =
        rarityRank(rarity) > rarityRank(PROVISIONAL_MAX_RARITY) ? PROVISIONAL_MAX_RARITY : rarity;
    }
    provisional.delete(key);
  }
  // Année sans aucun jeu installé (année en cours) : rareté provisoire calculée entre eux.
  for (const list of provisional.values()) {
    list.sort((a, b) => b.score - a.score || b.votes - a.votes || a.id - b.id);
    list.forEach((g, pos) => {
      const share = pos / list.length;
      const combo = params.tiers.reduce((a, t) => a + t.share, 0);
      result.get(g.id)!.rarity =
        share < combo && g.votes >= params.tiers.at(-1)!.minVotes
          ? PROVISIONAL_MAX_RARITY
          : share < combo + params.bonusShare
            ? 'bonus'
            : 'starter';
    });
  }

  for (const [id, minRarity] of overrides) {
    const current = result.get(id);
    if (current) current.rarity = maxRarity(current.rarity, minRarity);
  }
  return result;
}

/** Échelle logarithmique d'une part de popularité IGDB (valeurs autour de 1e-6 à 1e-2). */
function logScale(v: number | null): number {
  return v && v > 0 ? Math.log1p(v * 1e6) : 0;
}

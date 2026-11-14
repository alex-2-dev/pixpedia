import type { EconomyConfig } from './economy';
import { addParisDays } from './gameclock';

/**
 * Récompenses de saison (spec §26.3 bis) : paliers du set, classement des plus rapides, rangs
 * par pourcentage et participation. Fonctions pures : la base ne fait que les appliquer.
 */

export type SetTier = EconomyConfig['seasonSet.tiers'][number];

/**
 * Paliers atteints : pourcentage du set possédé, et pour un palier « avant la semaine N »
 * (Or rapide), set complet avant la fin de cette semaine (jours de Paris depuis le début).
 */
export function reachedTiers(
  owned: number,
  total: number,
  completedAt: Date | null,
  seasonStart: Date,
  tiers: readonly SetTier[],
): SetTier[] {
  if (total <= 0) return [];
  const pct = (owned / total) * 100;
  return tiers.filter((t) => {
    if (pct < t.percent) return false;
    if (t.beforeWeek === null) return true;
    return completedAt !== null && completedAt < addParisDays(seasonStart, t.beforeWeek * 7);
  });
}

/** Remplace « {season} » dans un titre par le code de la saison (« Légende S1 »). */
export const seasonTitle = (title: string, code: string) => title.replaceAll('{season}', code);

export interface Finisher {
  userId: number;
  completedAt: Date;
  passTier: number;
  accountCreatedAt: Date;
}

/**
 * Classement des plus rapides à finir le set : heure exacte de la dernière carte, puis le
 * niveau du passe (plus haut d'abord), puis l'ancienneté du compte (plus ancien d'abord).
 */
export function rankFinishers<T extends Finisher>(
  finishers: readonly T[],
): (T & { rank: number })[] {
  return [...finishers]
    .sort(
      (a, b) =>
        a.completedAt.getTime() - b.completedAt.getTime() ||
        b.passTier - a.passTier ||
        a.accountCreatedAt.getTime() - b.accountCreatedAt.getTime() ||
        a.userId - b.userId,
    )
    .map((f, i) => ({ ...f, rank: i + 1 }));
}

/**
 * Peut entrer dans le classement : compte créé avant le début de la saison, email vérifié, et
 * pas sanctionné par la modération.
 */
export function leaderboardEligible(
  user: { createdAt: Date; emailVerified: boolean; sanctioned: boolean },
  seasonStart: Date,
  rule: EconomyConfig['season.leaderboard'],
): boolean {
  if (rule.requireAccountBeforeStart && user.createdAt >= seasonStart) return false;
  return user.emailVerified && !user.sanctioned;
}

export interface RankReward {
  kind: 'top' | 'percent' | 'finisher';
  title: string | null;
  cosmetics: string[];
  collectionPacks: number;
  /** Carte de saison Holo numérotée selon le rang (top 100). */
  holoNumber: number | null;
  /** Rang en pourcentage des participants (« Top 1 % »), arrondi au supérieur. */
  topPercent: number | null;
}

/**
 * Récompense d'un rang : le top (1 à 10, 11 à 100), sinon le meilleur rang par pourcentage des
 * participants (top 1 %, 5 %, 10 %), sinon « set terminé » avec le rang exact.
 */
export function rankReward(
  rank: number,
  participants: number,
  code: string,
  eco: Pick<EconomyConfig, 'season.topRewards' | 'season.percentRanks'>,
): RankReward {
  const top = eco['season.topRewards'].find((t) => rank >= t.fromRank && rank <= t.toRank);
  if (top) {
    return {
      kind: 'top',
      title: seasonTitle(top.title, code),
      cosmetics: [...top.cosmetics],
      collectionPacks: top.collectionPacks,
      holoNumber: top.holoCard ? rank : null,
      topPercent: null,
    };
  }
  const share = participants > 0 ? (rank / participants) * 100 : 100;
  const pct = [...eco['season.percentRanks']]
    .sort((a, b) => a.topPercent - b.topPercent)
    .find((p) => share <= p.topPercent);
  if (pct) {
    return {
      kind: 'percent',
      title: pct.title ? seasonTitle(pct.title, code) : null,
      cosmetics: [...pct.cosmetics],
      collectionPacks: 0,
      holoNumber: null,
      topPercent: pct.topPercent,
    };
  }
  return {
    kind: 'finisher',
    title: null,
    cosmetics: [],
    collectionPacks: 0,
    holoNumber: null,
    topPercent: null,
  };
}

/** Participant de la saison (carte de saison et thème) : packs de saison ouverts et palier. */
export function isParticipant(
  progress: { packsOpened: number; tier: number },
  rule: EconomyConfig['season.participation'],
): boolean {
  return progress.packsOpened >= rule.seasonPacks && progress.tier >= rule.passTier;
}

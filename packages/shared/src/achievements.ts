import type { EconomyConfig } from './economy';

/** Succès (lot 6, §5.8) : paliers permanents. Réglages : clé `achievements` d'`economy_config`. */
export type AchievementsConfig = EconomyConfig['achievements'];
export type AchievementMetric = keyof AchievementsConfig;
/** Statistiques du joueur ; les paliers de collection se mesurent sur `cards`. */
export type AchievementStats = Record<Exclude<AchievementMetric, 'milestones'>, number>;
const valueOf = (stats: AchievementStats, metric: AchievementMetric) =>
  metric === 'milestones' ? stats.cards : stats[metric];

/** Ordre d'affichage et libellés (« 100 cartes », « Premier Hall of Fame »…). */
export const ACHIEVEMENT_METRICS: {
  metric: AchievementMetric;
  title: string;
  label: (n: number) => string;
}[] = [
  { metric: 'cards', title: 'Collection', label: (n) => `${n} cartes différentes` },
  {
    metric: 'milestones',
    title: 'Paliers de collection',
    label: (n) => `Palier des ${n} cartes`,
  },
  {
    metric: 'hof',
    title: 'Hall of Fame',
    label: (n) => (n === 1 ? 'Premier Hall of Fame' : `${n} Hall of Fame`),
  },
  {
    metric: 'final',
    title: 'Boss final',
    label: (n) => (n === 1 ? 'Premier Boss final' : `${n} Boss finals`),
  },
  {
    metric: 'setsDone',
    title: 'Sets complets',
    label: (n) => (n === 1 ? 'Premier set complet' : `${n} sets complets`),
  },
  { metric: 'packsOpened', title: 'Packs ouverts', label: (n) => `${n} packs ouverts` },
  {
    metric: 'duelWins',
    title: 'Duels',
    label: (n) => (n === 1 ? 'Première victoire en duel' : `${n} victoires en duel`),
  },
  {
    metric: 'trades',
    title: 'Échanges',
    label: (n) => (n === 1 ? 'Premier échange' : `${n} échanges`),
  },
  { metric: 'friends', title: 'Amis', label: (n) => (n === 1 ? 'Premier ami' : `${n} amis`) },
  {
    metric: 'forged',
    title: 'Forge',
    label: (n) => (n === 1 ? 'Première carte forgée' : `${n} cartes forgées`),
  },
];

export interface AchievementTierView {
  tier: number;
  target: number;
  shards: number;
  label: string;
  done: boolean;
}

/** Paliers de chaque mesure, atteints ou non, et le prochain à viser. */
export function achievementView(cfg: AchievementsConfig, stats: AchievementStats) {
  // Une mesure sans palier (lot fermé, réglage vide) n'est pas montrée.
  return ACHIEVEMENT_METRICS.filter(({ metric }) => (cfg[metric] ?? []).length).map(
    ({ metric, title, label }) => {
      const tiers: AchievementTierView[] = [...cfg[metric]]
        .sort((a, b) => a.target - b.target)
        .map((t, i) => ({
          tier: i + 1,
          target: t.target,
          shards: t.shards,
          label: label(t.target),
          done: valueOf(stats, metric) >= t.target,
        }));
      return {
        metric,
        title,
        value: valueOf(stats, metric),
        tiers,
        next: tiers.find((t) => !t.done) ?? null,
      };
    },
  );
}

/** Paliers atteints mais pas encore enregistrés (`have` : `metric:tier` déjà notés). */
export function newAchievements(
  cfg: AchievementsConfig,
  stats: AchievementStats,
  have: ReadonlySet<string>,
) {
  return achievementView(cfg, stats).flatMap((m) =>
    m.tiers
      .filter((t) => t.done && !have.has(`${m.metric}:${t.tier}`))
      .map((t) => ({ metric: m.metric, tier: t.tier, shards: t.shards, label: t.label })),
  );
}

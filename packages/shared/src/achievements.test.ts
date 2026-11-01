import { describe, expect, it } from 'vitest';
import { achievementView, newAchievements, type AchievementStats } from './achievements';
import { ECONOMY_DEFAULTS } from './economy';

const cfg = ECONOMY_DEFAULTS.achievements;
const zero: AchievementStats = {
  cards: 0,
  hof: 0,
  final: 0,
  setsDone: 0,
  packsOpened: 0,
  duelWins: 0,
  trades: 0,
  friends: 0,
  forged: 0,
};

describe('succès', () => {
  it('paliers atteints, prochain palier, libellés', () => {
    const view = achievementView(cfg, { ...zero, cards: 120, hof: 1 });
    const cards = view.find((m) => m.metric === 'cards')!;
    expect(cards.tiers.filter((t) => t.done).map((t) => t.label)).toEqual([
      '10 cartes différentes',
      '100 cartes différentes',
    ]);
    expect(cards.next?.target).toBe(500);
    expect(view.find((m) => m.metric === 'hof')!.tiers[0]!.label).toBe('Premier Hall of Fame');
  });

  it('seulement les paliers pas encore notés', () => {
    const fresh = newAchievements(cfg, { ...zero, cards: 120 }, new Set(['cards:1']));
    expect(fresh).toEqual([
      { metric: 'cards', tier: 2, shards: 30, label: '100 cartes différentes' },
      // Paliers de collection (01/11) : mesure à part, sur le même nombre de cartes.
      { metric: 'milestones', tier: 1, shards: 20, label: 'Palier des 100 cartes' },
    ]);
  });
});

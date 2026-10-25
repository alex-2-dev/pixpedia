import { describe, expect, it } from 'vitest';
import { ECONOMY_DEFAULTS, parseEconomyValue } from './economy';
import {
  ACCOUNT_QUESTS,
  PRESS_START_QUESTS,
  accountLevel,
  accountQuestValue,
  seasonQuestKey,
  seasonQuestsSchema,
  seasonWeek,
  unlockedSeasonQuests,
  type QuestStats,
} from './quests';

const rules = ECONOMY_DEFAULTS['account.xp'];

describe('niveau de compte (D3)', () => {
  it('niveau 1 à 0 XP, 100 puis 150 XP par niveau', () => {
    expect(accountLevel(0, rules)).toEqual({ level: 1, into: 0, need: 100, xp: 0 });
    expect(accountLevel(99, rules).level).toBe(1);
    expect(accountLevel(100, rules)).toMatchObject({ level: 2, into: 0, need: 150 });
    expect(accountLevel(260, rules)).toMatchObject({ level: 3, into: 10, need: 200 });
  });
  it('plafonné au niveau maximum', () => {
    expect(accountLevel(10_000_000, { ...rules, maxLevel: 5 })).toMatchObject({
      level: 5,
      need: null,
    });
  });
});

describe('quêtes de compte (D3)', () => {
  const zero = Object.fromEntries(ACCOUNT_QUESTS.map((q) => [q.stat, 0])) as unknown as QuestStats;
  it('codes uniques, des quêtes du jeu et 4 quêtes Discord', () => {
    expect(new Set(ACCOUNT_QUESTS.map((q) => q.code)).size).toBe(ACCOUNT_QUESTS.length);
    expect(ACCOUNT_QUESTS.filter((q) => q.category === 'discord').map((q) => q.code)).toEqual([
      'discord_link',
      'discord_profile',
      'discord_prediction',
      'discord_bug',
    ]);
    expect(ACCOUNT_QUESTS.filter((q) => q.category === 'game').length).toBeGreaterThanOrEqual(10);
  });
  it('quêtes Discord : seulement sur le compte principal', () => {
    const q = ACCOUNT_QUESTS.find((x) => x.code === 'discord_profile')!;
    expect(accountQuestValue(q, { ...zero, discordProfile: 1 })).toBe(0);
    expect(accountQuestValue(q, { ...zero, discordProfile: 1, discordPrimary: 1 })).toBe(1);
    const game = ACCOUNT_QUESTS.find((x) => x.code === 'packs_50')!;
    expect(accountQuestValue(game, { ...zero, packs: 12 })).toBe(12);
  });
});

describe('quêtes de saison (D4)', () => {
  it('PRESS START : 3 quêtes par semaine sur 12 semaines, valides', () => {
    expect(seasonQuestsSchema.safeParse(PRESS_START_QUESTS).success).toBe(true);
    for (let w = 1; w <= 12; w++) {
      expect(PRESS_START_QUESTS.filter((q) => q.week === w)).toHaveLength(3);
    }
    expect(parseEconomyValue('quests.season', PRESS_START_QUESTS).ok).toBe(true);
  });
  it('déblocage par semaine depuis le début de la saison', () => {
    const start = new Date('2027-01-08T18:00:00Z');
    expect(seasonWeek(start, new Date('2027-01-07T00:00:00Z'))).toBe(0);
    expect(seasonWeek(start, start)).toBe(1);
    expect(seasonWeek(start, new Date('2027-01-15T18:00:00Z'))).toBe(2);
    expect(unlockedSeasonQuests(PRESS_START_QUESTS, 2)).toHaveLength(6);
  });
  it('refuse une quête en double ou sans ses paramètres', () => {
    const one = PRESS_START_QUESTS[0]!;
    expect(seasonQuestsSchema.safeParse([one, one]).success).toBe(false);
    expect(seasonQuestsSchema.safeParse([{ ...one, code: 'x', metric: 'own_years' }]).success).toBe(
      false,
    );
    expect(
      seasonQuestsSchema.safeParse([{ ...one, code: 'y', metric: 'own_family' }]).success,
    ).toBe(false);
  });
  it('la clé de mesure tient compte des paramètres', () => {
    const [a, b] = PRESS_START_QUESTS.filter((q) => q.metric === 'own_years');
    expect(seasonQuestKey(a!)).not.toBe(seasonQuestKey(b!));
  });
});

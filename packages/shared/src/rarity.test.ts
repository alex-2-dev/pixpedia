import { describe, expect, it } from 'vitest';
import type { Rarity } from './constants';
import {
  DEFAULT_RARITY_PARAMS,
  assignRarities,
  nonZeroPercentRanks,
  yearGroup,
  type RarityInput,
} from './rarity';

const pop = (played: number | null = null) => ({
  played,
  wantToPlay: played,
  visits: played,
  playing: played,
});

/** `n` jeux connus d'une année, du plus prestigieux (id 1) au moins prestigieux. */
function year(y: number, n: number, idOffset = 0, votes = (i: number) => 5000 - i): RarityInput[] {
  return Array.from({ length: n }, (_, i) => ({
    id: idOffset + i + 1,
    year: y,
    rating: 90 - (i * 30) / n,
    votes: votes(i),
    popularity: pop(0.001 / (i + 1)),
    hasSummary: true,
  }));
}

function countBy(map: Map<number, { rarity: Rarity }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { rarity } of map.values()) out[rarity] = (out[rarity] ?? 0) + 1;
  return out;
}

describe('yearGroup', () => {
  const g = DEFAULT_RARITY_PARAMS.groups;
  it('une année par groupe à partir de 1990, des groupes fixes avant', () => {
    expect(yearGroup(2011, g)).toBe('2011');
    expect(yearGroup(1990, g)).toBe('1990');
    expect(yearGroup(1989, g)).toBe('1985-1989');
    expect(yearGroup(1985, g)).toBe('1985-1989');
    expect(yearGroup(1972, g)).toBe('-1984');
  });
});

describe('nonZeroPercentRanks', () => {
  it('classe seulement les valeurs non nulles, ex æquo au même rang', () => {
    expect(nonZeroPercentRanks([0, null, 3, 1, 3, 2])).toEqual([0, 0, 2 / 3, 0, 2 / 3, 1 / 3]);
  });
  it('une seule valeur non nulle vaut 1', () => {
    expect(nonZeroPercentRanks([0, 5])).toEqual([0, 1]);
  });
});

describe('assignRarities (v2)', () => {
  it('répartit les paliers par année : 1 %, 3 %, 6 %, 14,5 %, Bonus, Starter', () => {
    const r = assignRarities(year(2015, 1000));
    expect(countBy(r)).toEqual({
      hof: 10,
      final: 30,
      boss: 60,
      combo: 145,
      bonus: 375,
      starter: 380,
    });
    expect(r.get(1)?.rarity).toBe('hof');
    expect(r.get(11)?.rarity).toBe('final');
    expect(r.get(1000)?.rarity).toBe('starter');
  });

  it('classe chaque année séparément', () => {
    const r = assignRarities([...year(2011, 400), ...year(2017, 400, 400)]);
    expect(r.get(1)?.rarity).toBe('hof');
    expect(r.get(401)?.rarity).toBe('hof');
  });

  it('garantit 3 Hall of Fame à un petit groupe, si les votes le permettent', () => {
    const r = assignRarities(year(1978, 100));
    expect(countBy(r).hof).toBe(3);
  });

  it('fait descendre un jeu qui n’a pas les votes de son palier', () => {
    // Le 1er a le meilleur score mais seulement 40 votes : ni HoF (120) ni Boss final (60).
    const games = year(2015, 1000);
    games[0] = { ...games[0]!, votes: 40, popularity: pop(0.01) };
    const r = assignRarities(games);
    expect(r.get(1)?.rarity).toBe('boss');
  });

  it('un jeu inconnu est Starter et hors des paliers, même bien noté', () => {
    const obscure: RarityInput = {
      id: 9999,
      year: 2015,
      rating: 99,
      votes: 3,
      popularity: pop(null),
      hasSummary: true,
    };
    const r = assignRarities([...year(2015, 200), obscure]);
    expect(r.get(9999)).toMatchObject({ rarity: 'starter', isKnown: false });
  });

  it('connu : assez de votes, ou assez populaire, et une description', () => {
    const base = { year: 2015, rating: 80, hasSummary: true } as const;
    const r = assignRarities([
      ...year(2015, 50),
      { ...base, id: 101, votes: 25, popularity: pop(null) },
      { ...base, id: 102, votes: 0, popularity: pop(0.01) },
      { ...base, id: 103, votes: 25, popularity: pop(null), hasSummary: false },
      { ...base, id: 104, votes: 0, popularity: pop(0.0000001) },
    ]);
    expect(r.get(101)?.isKnown).toBe(true);
    expect(r.get(102)?.isKnown).toBe(true);
    expect(r.get(103)?.isKnown).toBe(false);
    expect(r.get(104)?.isKnown).toBe(false);
  });

  it('la popularité départage deux jeux de même note et mêmes votes', () => {
    const base = { year: 2011, rating: 85, votes: 2000, hasSummary: true } as const;
    const r = assignRarities([
      { ...base, id: 1, popularity: pop(0.0001) },
      { ...base, id: 2, popularity: pop(0.005) },
    ]);
    expect(r.get(2)!.score).toBeGreaterThan(r.get(1)!.score);
  });

  it('ne plafonne pas les votes en dessous du maximum de l’échelle', () => {
    const base = { year: 2011, rating: 85, hasSummary: true, popularity: pop(0.001) } as const;
    const r = assignRarities([
      { ...base, id: 1, votes: 900 },
      { ...base, id: 2, votes: 4000 },
    ]);
    expect(r.get(2)!.score).toBeGreaterThan(r.get(1)!.score);
  });

  it('les rarity_overrides relèvent la rareté, sans jamais la baisser', () => {
    const r = assignRarities(
      year(2015, 1000),
      DEFAULT_RARITY_PARAMS,
      new Map<number, Rarity>([
        [1000, 'boss'],
        [1, 'combo'],
      ]),
    );
    expect(r.get(1000)?.rarity).toBe('boss');
    expect(r.get(1)?.rarity).toBe('hof');
  });

  it('tient sur un catalogue complet (200 000 jeux)', () => {
    const r = assignRarities(year(2015, 200_000, 0, (i) => i % 500));
    expect(r.size).toBe(200_000);
  });

  it('un jeu récent ne prend pas de place et reste Combo au maximum', () => {
    const games = year(2025, 300);
    const hofBefore = assignRarities(games).get(3)!.rarity;
    const hype: RarityInput = {
      id: 999,
      year: 2025,
      rating: 95,
      votes: 3000,
      popularity: pop(0.01),
      hasSummary: true,
      provisional: true,
    };
    const r = assignRarities([...games, hype]);
    expect(r.get(999)?.rarity).toBe('combo');
    // Le 3e jeu installé garde sa place de Hall of Fame.
    expect(r.get(3)?.rarity).toBe(hofBefore);
    expect(hofBefore).toBe('hof');
  });

  it('année sans jeu installé : rareté provisoire entre jeux récents', () => {
    const r = assignRarities(year(2026, 100).map((g) => ({ ...g, provisional: true })));
    expect(Object.keys(countBy(r)).sort()).toEqual(['bonus', 'combo', 'starter']);
  });
});

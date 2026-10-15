import { describe, expect, it } from 'vitest';
import { aggregatePopularity } from './popularity';

describe('aggregatePopularity', () => {
  it('regroupe les 4 indicateurs par jeu et ignore les autres types', () => {
    const map = aggregatePopularity([
      { id: 1, game_id: 7346, popularity_type: 4, value: 0.002066 },
      { id: 2, game_id: 7346, popularity_type: 1, value: 0.000235 },
      { id: 3, game_id: 7346, popularity_type: 2, value: 0.000633 },
      { id: 4, game_id: 7346, popularity_type: 5, value: 0.9 },
      { id: 5, game_id: 1333, popularity_type: 4, value: 0.0001 },
    ]);
    expect(map.get(7346)).toEqual({
      visits: 0.000235,
      wantToPlay: 0.000633,
      playing: null,
      played: 0.002066,
    });
    expect(map.get(1333)).toEqual({
      visits: null,
      wantToPlay: null,
      playing: null,
      played: 0.0001,
    });
  });

  it('garde la plus haute valeur si un indicateur est répété', () => {
    const map = aggregatePopularity([
      { id: 1, game_id: 1, popularity_type: 1, value: 0.2 },
      { id: 2, game_id: 1, popularity_type: 1, value: 0.5 },
      { id: 3, game_id: 1, popularity_type: 1, value: Number.NaN },
    ]);
    expect(map.get(1)!.visits).toBe(0.5);
  });
});

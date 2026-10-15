import { describe, expect, it } from 'vitest';
import { gamesWhere } from './import';

describe('gamesWhere', () => {
  it('filtre l’import complet par id, type de jeu et jaquette', () => {
    expect(gamesWhere('full', 0, null)).toBe(
      'where id > 0 & game_type = (0,1,2,4,8,9,11) & cover != null',
    );
    expect(gamesWhere('full', 7, null, [1, 2, 4])).toBe(
      'where id > 7 & game_type = (1,2,4) & cover != null',
    );
  });

  it('filtre la sync incrémentale sur updated_at', () => {
    expect(gamesWhere('incremental', 42, new Date('2026-10-01T00:00:00Z'))).toBe(
      'where updated_at > 1790812800 & id > 42',
    );
  });
});

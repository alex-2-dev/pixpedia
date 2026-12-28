import { describe, expect, it } from 'vitest';
import { sortPackSlots } from './pack-slots';

describe('ordre des packs de l’accueil', () => {
  const s = (key: string, count: number) => ({ key, count });
  const keys = (list: { key: string }[]) => list.map((x) => x.key);

  it('ouvrables d’abord, sans changer l’ordre dans chaque groupe', () => {
    const list = [s('standard', 0), s('season', 2), s('event', 0), s('combat', 1)];
    expect(keys(sortPackSlots(list))).toEqual(['season', 'combat', 'standard', 'event']);
    // La liste reçue n'est pas modifiée.
    expect(list[0]!.key).toBe('standard');
  });
  it('aucun ouvrable, un seul ou aucun pack', () => {
    expect(keys(sortPackSlots([s('a', 0), s('b', 0)]))).toEqual(['a', 'b']);
    expect(keys(sortPackSlots([s('a', 0)]))).toEqual(['a']);
    expect(sortPackSlots([])).toEqual([]);
  });
});

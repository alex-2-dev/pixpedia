import { describe, expect, it } from 'vitest';
import { resolveEditions, type EditionEdge, type EditionNode } from './editions';

const node = (id: number, year: number, eligible = true, keepSeparate = false): EditionNode => ({
  id,
  year,
  eligible,
  keepSeparate,
});

describe('resolveEditions', () => {
  it('rattache remakes, remasters et portages à leur original', () => {
    const { rootOf, kindOf } = resolveEditions(
      [node(1, 1998), node(2, 2019), node(3, 2011, false), node(4, 2006)],
      [
        { parentId: 1, childId: 2, kind: 'remake' },
        { parentId: 1, childId: 3, kind: 'port' },
        { parentId: 1, childId: 4, kind: 'remaster' },
      ],
    );
    expect([...rootOf.values()]).toEqual([1, 1, 1, 1]);
    expect(Object.fromEntries(kindOf)).toEqual({
      1: 'original',
      2: 'remake',
      3: 'port',
      4: 'remaster',
    });
  });

  it('remonte les chaînes (portage d’un remaster) jusqu’à l’original', () => {
    const { rootOf } = resolveEditions(
      [node(1, 1990), node(2, 2005), node(3, 2010, false)],
      [
        { parentId: 1, childId: 2, kind: 'remaster' },
        { parentId: 2, childId: 3, kind: 'port' },
      ],
    );
    expect(rootOf.get(3)).toBe(1);
  });

  it('prend la version éligible la plus ancienne si l’original n’est pas une carte', () => {
    const { rootOf, kindOf } = resolveEditions(
      [node(1, 1985, false), node(5, 2010), node(4, 2003)],
      [
        { parentId: 1, childId: 5, kind: 'remake' },
        { parentId: 1, childId: 4, kind: 'port' },
      ],
    );
    expect(rootOf.get(1)).toBe(4);
    expect(rootOf.get(5)).toBe(4);
    expect(kindOf.get(1)).toBe('original');
    expect(kindOf.get(4)).toBe('original');
  });

  it('garde à part un jeu marqué « carte séparée » (FF7 Remake)', () => {
    const { rootOf } = resolveEditions(
      [node(1, 1997), node(2, 2020, true, true)],
      [{ parentId: 1, childId: 2, kind: 'remake' }],
    );
    expect(rootOf.get(2)).toBe(2);
  });

  it('ignore une famille sans carte possible et les liens vers des jeux absents', () => {
    const { rootOf } = resolveEditions(
      [node(1, 2000, false), node(2, 2001, false), node(3, 2002)],
      [
        { parentId: 1, childId: 2, kind: 'port' },
        { parentId: 99, childId: 3, kind: 'port' },
      ],
    );
    expect(rootOf.has(1)).toBe(false);
    expect(rootOf.get(3)).toBe(3);
  });

  it('choisit l’original de plus petit id et résiste aux boucles', () => {
    const edges: EditionEdge[] = [
      { parentId: 7, childId: 3, kind: 'port' },
      { parentId: 2, childId: 3, kind: 'port' },
      { parentId: 3, childId: 2, kind: 'port' },
    ];
    const { rootOf } = resolveEditions([node(2, 2000), node(3, 2001), node(7, 2002)], edges);
    expect(rootOf.get(7)).toBe(7);
    expect(new Set([rootOf.get(2), rootOf.get(3)]).size).toBe(1);
  });
});

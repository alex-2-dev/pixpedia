import { describe, expect, it } from 'vitest';
import {
  bestEdition,
  copyEdition,
  displayedEdition,
  groupEditions,
  type EditionCopy,
} from './editions-view';

const copies: EditionCopy[] = [
  { copyId: 10, edition: 'arena', quantity: 1 },
  { copyId: 11, edition: 'normal', quantity: 2 },
  { copyId: 12, edition: 'holo', quantity: 1 },
  { copyId: 13, edition: 'normal', quantity: 1 },
  { copyId: 14, edition: 'season', quantity: 1 },
];

describe('éditions du classeur', () => {
  it('édition d’un exemplaire', () => {
    expect(copyEdition({ finish: 'normal', seasonId: 3 })).toBe('season');
    expect(copyEdition({ finish: 'full_art' })).toBe('fullart');
    expect(copyEdition({ finish: 'arena' })).toBe('arena');
    expect(copyEdition({ finish: 'normal' })).toBe('normal');
  });

  it('mode complet : éditions regroupées et dans l’ordre fixe', () => {
    const groups = groupEditions(copies);
    expect(groups.map((g) => g.edition)).toEqual(['normal', 'holo', 'season', 'arena']);
    // Exemplaires libres et liés d'une même édition : une seule vignette, quantités additionnées.
    expect(groups[0]).toMatchObject({ copyId: 11, copyIds: [11, 13], quantity: 3 });
  });

  it('meilleure édition : Full art > Holo > Arène > VIP > Saison > Combat > Normale', () => {
    expect(bestEdition(['normal', 'holo', 'arena'])).toBe('holo');
    expect(bestEdition(['normal', 'season', 'arena'])).toBe('arena');
    expect(bestEdition(['fullart', 'holo'])).toBe('fullart');
    expect(bestEdition(['combat', 'normal'])).toBe('combat');
    expect(bestEdition([])).toBe('normal');
  });

  it('mode compact : choix du joueur, sinon la meilleure', () => {
    const groups = groupEditions(copies);
    expect(displayedEdition(groups, null).edition).toBe('holo');
    expect(displayedEdition(groups, 14).edition).toBe('season');
    // Exemplaire choisi qui n'existe plus : retour à la meilleure.
    expect(displayedEdition(groups, 999).edition).toBe('holo');
  });

  it('filtre d’édition : force l’édition affichée', () => {
    const groups = groupEditions(copies);
    expect(displayedEdition(groups, 12, ['arena']).edition).toBe('arena');
    expect(displayedEdition(groups, null, ['normal', 'season']).edition).toBe('season');
  });
});

import { describe, expect, it } from 'vitest';
import { earnedTitles, profileVisibility, seasonCosmeticLabel } from './community';

describe('profil public', () => {
  it('confidentialité : public, amis, privé, blocage', () => {
    expect(profileVisibility('public', 'none')).toBe('full');
    expect(profileVisibility('friends', 'none')).toBe('card');
    expect(profileVisibility('friends', 'friend')).toBe('full');
    expect(profileVisibility('private', 'friend')).toBe('card');
    expect(profileVisibility('private', 'self')).toBe('full');
    expect(profileVisibility('public', 'blocked')).toBe('hidden');
  });

  it('titres gagnés selon la progression', () => {
    const none = earnedTitles({ cards: 0, hof: 0, setsDone: 0, duelWins: 0 });
    expect(none.map((t) => t.ref)).toEqual(['earned:rookie']);
    const big = earnedTitles({ cards: 600, hof: 1, setsDone: 5, duelWins: 12 });
    expect(big.map((t) => t.ref)).toEqual([
      'earned:rookie',
      'earned:collector',
      'earned:archivist',
      'earned:legend-hunter',
      'earned:completionist',
      'earned:duelist',
    ]);
  });

  it('libellé des cosmétiques de saison', () => {
    expect(seasonCosmeticLabel('S0:title:12')).toBe('Titre de la saison S0 (palier 12)');
    expect(seasonCosmeticLabel('n’importe quoi')).toBeNull();
  });
});

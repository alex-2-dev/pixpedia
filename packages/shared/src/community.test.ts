import { describe, expect, it } from 'vitest';
import {
  cosmeticLabel,
  cosmeticName,
  earnedTitles,
  profileVisibility,
  wantsDropMention,
} from './community';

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
    expect(cosmeticLabel('S0:title:12')).toBe('Titre de la saison S0 (palier 12)');
    expect(cosmeticLabel('clan:RTG:2026-10-19:badge')).toBe(
      'Badge du coffre RTG (semaine du 19/10)',
    );
    expect(cosmeticLabel('clan:2026-10:title:1')).toBe('Clan champion d’octobre 2026');
    expect(cosmeticLabel('clan:2026-10:frame:2')).toBe(
      'Cadre du classement des clans (octobre 2026, 2e)',
    );
    expect(cosmeticLabel('n’importe quoi')).toBeNull();
  });
});

describe('libellés des cosmétiques (retours de test B1)', () => {
  // Toutes les formes de référence écrites par le jeu : jamais d'identifiant brut à l'écran.
  const refs: [string, string][] = [
    ['S0:bronze:badge', 'badge'],
    ['S0:goldFast:frame', 'frame'],
    ['S0:frame:10', 'frame'],
    ['S0:background:19', 'background'],
    ['S0:reaction:14', 'reaction'],
    ['S0:cardBack:20', 'cardBack'],
    ['S0:avatar:4', 'avatar'],
    ['S0:seasonCard', 'seasonCard'],
    ['S0:seasonCardHolo:7', 'seasonCardHolo'],
    ['S0:title:Testeur de la première heure', 'title'],
    ['S3:duel:legend:badge', 'badge'],
    ['S1:rank:frame', 'frame'],
    ['S2:faction:sega:badge', 'badge'],
    ['event:WORLDS26:3:badge', 'badge'],
    ['clan:ABC:2026-10-19:badge', 'badge'],
    ['inconnu:truc:machin', 'badge'],
  ];
  it.each(refs)('%s', (ref, kind) => {
    const label = cosmeticName(ref, kind);
    expect(label).not.toMatch(/^[\w-]+:[\w-]+(:[\w-]+)?$/);
    expect(label.length).toBeGreaterThan(2);
  });
  it('quelques libellés exacts', () => {
    expect(cosmeticName('S0:bronze:badge')).toBe('Badge Bronze du set S0');
    expect(cosmeticName('S0:title:Testeur de la première heure')).toBe(
      'Testeur de la première heure',
    );
    expect(cosmeticName('S3:duel:legend:badge')).toBe('Badge de duel Légende (S3)');
  });
});

describe('mention Discord dans #drops (26/10)', () => {
  it('choix du joueur, sinon profil public', () => {
    expect(wantsDropMention('public', null)).toBe(true);
    expect(wantsDropMention('friends', null)).toBe(false);
    expect(wantsDropMention('friends', true)).toBe(true);
    expect(wantsDropMention('public', false)).toBe(false);
  });
});

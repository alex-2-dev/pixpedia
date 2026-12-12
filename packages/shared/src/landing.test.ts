import { describe, expect, it } from 'vitest';
import { agoLabel, landingLinks } from './landing';

describe('page d’accueil pixpedia.fr', () => {
  const openedAt = '2026-12-20T18:00:00.000Z';
  it('avant le lancement : pré-inscription sur play., connexion sur la bêta', () => {
    expect(landingLinks(openedAt, new Date('2026-12-12T12:00:00Z'))).toEqual({
      launched: false,
      primary: 'https://play.pixpedia.fr/',
      login: 'https://beta.pixpedia.fr/connexion',
      beta: 'https://beta.pixpedia.fr/',
    });
    expect(landingLinks(null, new Date('2027-01-01T00:00:00Z')).launched).toBe(false);
  });
  it('après le lancement : tout mène à play.', () => {
    expect(landingLinks(openedAt, new Date(openedAt))).toEqual({
      launched: true,
      primary: 'https://play.pixpedia.fr/',
      login: 'https://play.pixpedia.fr/connexion',
      beta: null,
    });
  });
  it('agoLabel', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    expect(agoLabel('2026-12-12T11:59:40Z', now)).toBe('à l’instant');
    expect(agoLabel('2026-12-12T11:48:00Z', now)).toBe('il y a 12 min');
    expect(agoLabel('2026-12-12T09:00:00Z', now)).toBe('il y a 3 h');
    expect(agoLabel('2026-12-10T09:00:00Z', now)).toBe('il y a 2 j');
    // Horloge en avance : jamais « il y a -1 min ».
    expect(agoLabel('2026-12-12T12:05:00Z', now)).toBe('à l’instant');
  });
});

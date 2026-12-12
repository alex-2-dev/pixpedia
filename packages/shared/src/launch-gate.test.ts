import { describe, expect, it } from 'vitest';
import { countdownParts, isLaunched, launchGate } from './launch-gate';

const base = {
  playHost: 'play.pixpedia.fr',
  betaHost: 'beta.pixpedia.fr',
  openedAt: '2026-12-20T18:00:00.000Z',
  isAdmin: false,
  path: '/',
};
const before = new Date('2026-12-15T12:00:00Z');
const after = new Date('2026-12-20T18:00:00Z');

describe('écran de lancement (sous-domaines)', () => {
  it('play. avant le lancement : compte à rebours, sauf pages ouvertes et admins', () => {
    expect(launchGate({ ...base, host: 'play.pixpedia.fr', now: before })).toEqual({
      kind: 'countdown',
    });
    expect(
      launchGate({ ...base, host: 'play.pixpedia.fr', now: before, path: '/collection' }).kind,
    ).toBe('countdown');
    for (const path of ['/preinscription', '/preinscription/confirmer', '/cgu', '/connexion']) {
      expect(launchGate({ ...base, host: 'play.pixpedia.fr', now: before, path }).kind).toBe(
        'game',
      );
    }
    // Préfixe exact : « /preinscriptionX » n'est pas une page ouverte.
    expect(launchGate({ ...base, host: 'play.pixpedia.fr', now: before, path: '/cguX' }).kind).toBe(
      'countdown',
    );
    expect(launchGate({ ...base, host: 'play.pixpedia.fr', now: before, isAdmin: true }).kind).toBe(
      'game',
    );
  });

  it('date pas encore fixée : play. reste fermé, beta. reste ouvert', () => {
    expect(launchGate({ ...base, openedAt: null, host: 'play.pixpedia.fr', now: after }).kind).toBe(
      'countdown',
    );
    expect(launchGate({ ...base, openedAt: null, host: 'beta.pixpedia.fr', now: after }).kind).toBe(
      'game',
    );
  });

  it('après le lancement : play. ouvert, beta. renvoie vers play. (même chemin)', () => {
    expect(launchGate({ ...base, host: 'play.pixpedia.fr', now: after }).kind).toBe('game');
    expect(
      launchGate({ ...base, host: 'beta.pixpedia.fr', now: after, path: '/albums/S1?x=1' }),
    ).toEqual({ kind: 'redirect', url: 'https://play.pixpedia.fr/albums/S1?x=1' });
    expect(launchGate({ ...base, host: 'beta.pixpedia.fr', now: before }).kind).toBe('game');
  });

  it('sans hôtes configurés (dev, ancienne adresse) : toujours le jeu', () => {
    expect(
      launchGate({ host: 'localhost', openedAt: null, now: before, isAdmin: false, path: '/' }),
    ).toEqual({ kind: 'game' });
  });

  it('isLaunched et countdownParts', () => {
    expect(isLaunched('pas une date', after)).toBe(false);
    expect(countdownParts(base.openedAt, new Date('2026-12-19T16:58:57Z'))).toEqual({
      days: 1,
      hours: 1,
      minutes: 1,
      seconds: 3,
      done: false,
    });
    expect(countdownParts(base.openedAt, after).done).toBe(true);
  });
});

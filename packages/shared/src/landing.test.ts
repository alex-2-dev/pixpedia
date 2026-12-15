import { describe, expect, it } from 'vitest';
import {
  agoLabel,
  landingLinks,
  parseSampleRarities,
  pickCataloguePage,
  PREREG_DISPLAY_MIN,
  sampleSlots,
  SAMPLE_MAX,
  showPreregCount,
} from './landing';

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

describe('compteur de pré-inscrits', () => {
  it('masqué sous le seuil, affiché à partir du seuil', () => {
    expect(PREREG_DISPLAY_MIN).toBe(50);
    expect(showPreregCount(0)).toBe(false);
    expect(showPreregCount(3)).toBe(false);
    expect(showPreregCount(49)).toBe(false);
    expect(showPreregCount(50)).toBe(true);
    expect(showPreregCount(1200)).toBe(true);
  });
  it('seuil réglable', () => {
    expect(showPreregCount(3, 1)).toBe(true);
    expect(showPreregCount(3, 10)).toBe(false);
  });
});

describe('page du catalogue tirée au hasard', () => {
  it('toujours une page complète (206 Hall of Fame par 40 : pages 1 à 5, jamais la 6e de 6 cartes)', () => {
    expect(pickCataloguePage(206, 40, 500, 0)).toBe(1);
    expect(pickCataloguePage(206, 40, 500, 0.999)).toBe(5);
  });
  it('moins de cartes que la page : page 1', () => {
    expect(pickCataloguePage(12, 40, 500, 0.9)).toBe(1);
    expect(pickCataloguePage(0, 40, 500, 0.5)).toBe(1);
  });
  it('plafond de pages (grand OFFSET évité)', () => {
    expect(pickCataloguePage(139_073, 1, 500, 0.999)).toBe(500);
  });
});

describe('échantillon de cartes (GET /catalogue/sample)', () => {
  it('lit une liste de raretés valide', () => {
    expect(parseSampleRarities('starter,starter,hof')).toEqual(['starter', 'starter', 'hof']);
  });
  it('refuse vide, inconnu ou trop long', () => {
    expect(parseSampleRarities(undefined)).toBeNull();
    expect(parseSampleRarities('')).toBeNull();
    expect(parseSampleRarities('starter,legendaire')).toBeNull();
    expect(
      parseSampleRarities(
        Array(SAMPLE_MAX + 1)
          .fill('bonus')
          .join(','),
      ),
    ).toBeNull();
  });
  it('un emplacement par rareté demandée, dans l’ordre, entre 1 et n', () => {
    const slots = sampleSlots(['bonus', 'starter', 'bonus'], { starter: 3, bonus: 5 }, () => 0);
    expect(slots).toEqual([
      { rarity: 'bonus', idx: 1 },
      { rarity: 'starter', idx: 1 },
      { rarity: 'bonus', idx: 2 },
    ]);
  });
  it('jamais deux fois le même emplacement, même au hasard', () => {
    for (let t = 0; t < 200; t++) {
      const slots = sampleSlots(['combo', 'combo', 'combo'], { combo: 3 }, (max) =>
        Math.floor(Math.random() * max),
      );
      expect(new Set(slots.map((s) => s.idx)).size).toBe(3);
      for (const s of slots) expect(s.idx).toBeGreaterThanOrEqual(1);
      for (const s of slots) expect(s.idx).toBeLessThanOrEqual(3);
    }
  });
  it('saute une rareté vide ou épuisée', () => {
    expect(sampleSlots(['hof', 'final', 'final'], { final: 1 }, () => 0)).toEqual([
      { rarity: 'final', idx: 1 },
    ]);
  });
});

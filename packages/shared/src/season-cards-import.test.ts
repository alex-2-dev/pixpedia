import { describe, expect, it } from 'vitest';
import { parseRarity, parseSeasonCardsCsv } from './season-cards-import';

describe('import CSV des cartes de saison', () => {
  it('lit le format Excel français (;), BOM, commentaires, libellés de rareté', () => {
    const csv = [
      '﻿# Cartes ajoutées le 12/12',
      'igdb_id;rarete;faction;nom',
      '1020;boss;playstation;Grand Theft Auto V',
      '',
      '7346;Hall of Fame;Nintendo;"Zelda; Breath of the Wild"',
      '# ligne ignorée',
      '233;Boss final;;',
    ].join('\r\n');
    const r = parseSeasonCardsCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { line: 3, gameId: 1020, rarity: 'boss', faction: 'playstation', name: 'Grand Theft Auto V' },
      {
        line: 5,
        gameId: 7346,
        rarity: 'hof',
        faction: 'nintendo',
        name: 'Zelda; Breath of the Wild',
      },
      { line: 7, gameId: 233, rarity: 'final', faction: null, name: null },
    ]);
  });

  it('virgule comme séparateur, colonnes dans un autre ordre, faction absente', () => {
    const r = parseSeasonCardsCsv('rarity,id\ncombo,12\nstarter,13');
    expect(r.rows.map((x) => [x.gameId, x.rarity, x.faction])).toEqual([
      [12, 'combo', null],
      [13, 'starter', null],
    ]);
  });

  it('signale chaque ligne fautive sans bloquer les autres', () => {
    const r = parseSeasonCardsCsv(
      'igdb_id;rarete\nabc;boss\n10;légendaire\n11;combo\n11;boss\n-4;boss',
    );
    expect(r.rows.map((x) => x.gameId)).toEqual([11]);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 5, 6]);
    expect(r.errors[2]!.message).toMatch(/déjà ligne 4/);
  });

  it('en-tête manquant ou fichier vide', () => {
    expect(parseSeasonCardsCsv('').errors[0]!.message).toBe('Fichier vide.');
    expect(parseSeasonCardsCsv('jeu;niveau\n1;boss').errors[0]!.message).toMatch(/En-tête/);
  });

  it('raretés : clés et libellés, sans casse ni accents', () => {
    expect(parseRarity(' BOSS  FINAL ')).toBe('final');
    expect(parseRarity('Hall of fame')).toBe('hof');
    expect(parseRarity('Stärter')).toBe('starter');
    expect(parseRarity('épique')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { decodeList, encodeList, listSchema, resolveList, sortDir } from './lists';

const p = (s: string) => new URLSearchParams(s);

describe('listes : URL > profil > défauts', () => {
  it('lit tri, sens, choix multiples et drapeau depuis l’URL', () => {
    expect(
      decodeList(
        'codex',
        p('sort=rarity&dir=asc&rarity=boss,final&platform=n64&dupes=1&search=zelda'),
      ),
    ).toEqual({
      sort: 'rarity',
      dir: 'asc',
      rarity: ['boss', 'final'],
      platform: ['n64'],
      dupes: true,
      search: 'zelda',
    });
  });

  it('ignore une valeur inconnue sans perdre les autres', () => {
    expect(decodeList('codex', p('sort=pirate&rarity=boss,legendaire&finish=holo'))).toEqual({
      rarity: ['boss'],
      finish: ['holo'],
    });
  });

  it('n’écrit dans l’URL ni les valeurs par défaut ni les champs vides', () => {
    expect(encodeList('codex', { sort: 'recent', rarity: [], dupes: false }).toString()).toBe('');
    expect(
      encodeList('codex', { sort: 'copies', rarity: ['boss', 'hof'], dupes: true }).toString(),
    ).toBe('sort=copies&rarity=boss%2Chof&dupes=1');
  });

  it('aller-retour URL → état → URL', () => {
    const url = 'sort=rarity&dir=desc&rarity=combo&show=missing&q=mario';
    expect(encodeList('setDetail', decodeList('setDetail', p(url))).toString()).toBe(url);
  });

  it('priorité : URL, sinon profil, sinon défauts', () => {
    const saved = { sort: 'name' as const };
    expect(resolveList('codex', p('sort=year'), saved)).toEqual({ sort: 'year' });
    expect(resolveList('codex', p(''), saved)).toEqual(saved);
    expect(resolveList('codex', p('page=2'), undefined)).toEqual({});
  });

  it('chaque tri a son sens naturel, que dir inverse', () => {
    expect(sortDir('name', undefined)).toBe('asc');
    expect(sortDir('rarity', undefined)).toBe('desc');
    expect(sortDir('rarity', 'asc')).toBe('asc');
  });

  it('valide ce que le serveur enregistre', () => {
    expect(listSchema('codex').safeParse({ sort: 'rarity', rarity: ['boss'] }).success).toBe(true);
    expect(listSchema('codex').safeParse({ sort: 'drop table' }).success).toBe(false);
    expect(listSchema('codex').safeParse({ inconnu: 1 }).success).toBe(false);
  });
});

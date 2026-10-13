import { describe, expect, it } from 'vitest';
import {
  SET_TYPES,
  SHARDS_PER_DUPLICATE,
  recyclableCopies,
  rarityFallbackOrder,
  tradeableCopies,
  recycleValue,
} from './progression';

describe('types de sets', () => {
  it('couvre plateforme, décennie, année, genre, thème, développeur, éditeur et franchise', () => {
    expect(SET_TYPES.map((t) => t.type)).toEqual([
      'platform',
      'decade',
      'year',
      'genre',
      'theme',
      'developer',
      'publisher',
      'franchise',
    ]);
  });
});

describe('recyclage des doublons (spec §5.6)', () => {
  it('donne des éclats selon la rareté', () => {
    expect(SHARDS_PER_DUPLICATE).toEqual({
      starter: 1,
      bonus: 3,
      combo: 10,
      boss: 40,
      final: 150,
      hof: 500,
    });
    expect(recycleValue('boss', 3)).toBe(120);
  });

  it('garde toujours un exemplaire de chaque carte et finition', () => {
    expect(recyclableCopies({ quantity: 1, isBound: false })).toBe(0);
    expect(recyclableCopies({ quantity: 4, isBound: false })).toBe(3);
  });

  it('recycle une carte liée (en éclats liés), jamais le dernier exemplaire', () => {
    expect(recyclableCopies({ quantity: 5, isBound: true })).toBe(4);
    expect(recyclableCopies({ quantity: 1, isBound: true })).toBe(0);
  });

  it('ne touche ni aux doublons marqués pour l’échange ni aux exemplaires verrouillés', () => {
    expect(recyclableCopies({ quantity: 5, isBound: false, forTrade: 2 })).toBe(2);
    expect(recyclableCopies({ quantity: 5, isBound: false, forTrade: 2, locked: 2 })).toBe(0);
    expect(recyclableCopies({ quantity: 3, isBound: false, locked: 5 })).toBe(0);
  });

  it('marque pour l’échange les doublons libres seulement', () => {
    expect(tradeableCopies({ quantity: 4, isBound: false })).toBe(3);
    expect(tradeableCopies({ quantity: 4, isBound: false, locked: 1 })).toBe(2);
    expect(tradeableCopies({ quantity: 4, isBound: true })).toBe(0);
    expect(tradeableCopies({ quantity: 4, isBound: false, finish: 'arena' })).toBe(0);
  });

  it('barème des nouvelles raretés (spec §5.6)', () => {
    expect(SHARDS_PER_DUPLICATE).toEqual({
      starter: 1,
      bonus: 3,
      combo: 10,
      boss: 40,
      final: 150,
      hof: 500,
    });
    expect(recycleValue('final', 2)).toBe(300);
  });

  it('ne recycle jamais une Édition Arène', () => {
    expect(recyclableCopies({ quantity: 5, isBound: true, finish: 'arena' })).toBe(0);
    expect(recyclableCopies({ quantity: 5, isBound: false, finish: 'arena' })).toBe(0);
    expect(recyclableCopies({ quantity: 3, isBound: false, finish: 'holo' })).toBe(2);
  });
});

describe('rarityFallbackOrder', () => {
  it('essaie la rareté tirée, puis en dessous, puis au-dessus', () => {
    expect(rarityFallbackOrder('combo')).toEqual([
      'combo',
      'bonus',
      'starter',
      'boss',
      'final',
      'hof',
    ]);
    expect(rarityFallbackOrder('starter')).toEqual([
      'starter',
      'bonus',
      'combo',
      'boss',
      'final',
      'hof',
    ]);
    expect(rarityFallbackOrder('hof')).toEqual([
      'hof',
      'final',
      'boss',
      'combo',
      'bonus',
      'starter',
    ]);
  });
});

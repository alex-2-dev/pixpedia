import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUND_SHOP_OFFERS, boundShopCosmetic, boundShopOffersSchema } from './bound-shop';
import { parseShopCosmetic } from './shop-cosmetics';

describe('boutique d’éclats liés', () => {
  it('les offres de départ sont valides et pointent sur le catalogue', () => {
    expect(boundShopOffersSchema.safeParse(DEFAULT_BOUND_SHOP_OFFERS).success).toBe(true);
    for (const o of DEFAULT_BOUND_SHOP_OFFERS) {
      const c = boundShopCosmetic(o);
      if (o.kind === 'title') expect(c).toEqual({ ref: `shop:title:${o.ref}`, kind: 'title' });
      else expect(parseShopCosmetic(c.ref)).toEqual({ kind: o.kind, code: o.ref });
    }
  });

  it('dos de carte : même référence et même type que la boutique d’Octets', () => {
    expect(boundShopCosmetic({ kind: 'card_back', ref: 'cristal' })).toEqual({
      ref: 'shop:cardBack:cristal',
      kind: 'cardBack',
    });
  });

  it('refuse un visuel inconnu et deux codes identiques', () => {
    const bad = { code: 'x-1', kind: 'frame', ref: 'inconnu', name: 'Cadre', price: 10 };
    expect(boundShopOffersSchema.safeParse([bad]).success).toBe(false);
    const ok = DEFAULT_BOUND_SHOP_OFFERS[0]!;
    expect(boundShopOffersSchema.safeParse([ok, ok]).success).toBe(false);
  });
});

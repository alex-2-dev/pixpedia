import { describe, expect, it } from 'vitest';
import { cosmeticName } from './community';
import {
  ANIMATED_AVATARS,
  DECOR_CARD_BACKS,
  PROFILE_BACKGROUNDS,
  PROFILE_FRAMES,
  animatedAvatarOf,
  decorCardBackOf,
  parseShopCosmetic,
  shopCosmeticRef,
  shopOfferError,
} from './shop-cosmetics';

describe('objets de profil en Octets : catalogue', () => {
  it('codes uniques et au bon format, par type', () => {
    for (const list of [ANIMATED_AVATARS, PROFILE_FRAMES, PROFILE_BACKGROUNDS, DECOR_CARD_BACKS]) {
      const codes = list.map((x) => x.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const c of codes) expect(c).toMatch(/^[a-z0-9-]{2,40}$/);
    }
  });
  it('avatars animés : 2 à 4 images 8×8, seulement # * et .', () => {
    for (const a of ANIMATED_AVATARS) {
      expect(a.frames.length).toBeGreaterThanOrEqual(2);
      expect(a.frames.length).toBeLessThanOrEqual(4);
      expect(a.fps).toBeGreaterThan(0);
      for (const f of a.frames) {
        expect(f).toHaveLength(8);
        for (const row of f) expect(row).toMatch(/^[#*.]{8}$/);
      }
    }
  });
  it('couleurs en hexadécimal', () => {
    const hex = /^#[0-9A-F]{6}$/i;
    for (const f of PROFILE_FRAMES) f.colors.forEach((c) => expect(c).toMatch(hex));
    for (const b of PROFILE_BACKGROUNDS) [b.base, b.accent].forEach((c) => expect(c).toMatch(hex));
    for (const d of DECOR_CARD_BACKS)
      Object.values(d.colors).forEach((c) => expect(c).toMatch(hex));
  });
});

describe('objets de profil : références', () => {
  it('aller-retour de la référence, nom lisible', () => {
    const ref = shopCosmeticRef('card_back', 'minuit');
    expect(ref).toBe('shop:cardBack:minuit');
    expect(parseShopCosmetic(ref)).toEqual({ kind: 'card_back', code: 'minuit' });
    expect(decorCardBackOf(ref)?.name).toBe('Dos minuit');
    expect(cosmeticName(shopCosmeticRef('frame', 'neon'), 'frame')).toBe('Cadre néon');
  });
  it('référence inconnue ou d’un autre type : rien', () => {
    expect(parseShopCosmetic('shop:frame:inexistant')).toBeNull();
    expect(parseShopCosmetic('S0:avatar:4')).toBeNull();
    expect(animatedAvatarOf(shopCosmeticRef('frame', 'neon'))).toBeNull();
    expect(parseShopCosmetic(null)).toBeNull();
  });
});

describe('shopOfferError (offres du dashboard)', () => {
  it('accepte un visuel du catalogue, un titre court et une tenue (vérifiée en base)', () => {
    expect(shopOfferError({ kind: 'frame', ref: 'neon' })).toBeNull();
    expect(shopOfferError({ kind: 'card_back', ref: 'minuit' })).toBeNull();
    expect(shopOfferError({ kind: 'title', ref: 'Mécène' })).toBeNull();
    expect(shopOfferError({ kind: 'pix', ref: 'shop_red_scarf' })).toBeNull();
  });
  it('refuse un code inconnu, un titre vide ou trop long', () => {
    expect(shopOfferError({ kind: 'frame', ref: 'minuit' })).toBe('offer_ref_unknown');
    expect(shopOfferError({ kind: 'avatar', ref: 'nope' })).toBe('offer_ref_unknown');
    expect(shopOfferError({ kind: 'title', ref: ' ' })).toBe('offer_ref_unknown');
    expect(shopOfferError({ kind: 'title', ref: 'x'.repeat(41) })).toBe('offer_ref_unknown');
  });
  it('fin de vente après le début', () => {
    const from = new Date('2027-01-01T00:00:00Z');
    expect(
      shopOfferError({ kind: 'frame', ref: 'or', availableFrom: from, availableUntil: from }),
    ).toBe('offer_dates');
    expect(
      shopOfferError({
        kind: 'frame',
        ref: 'or',
        availableFrom: from,
        availableUntil: new Date('2027-02-01T00:00:00Z'),
      }),
    ).toBeNull();
  });
});

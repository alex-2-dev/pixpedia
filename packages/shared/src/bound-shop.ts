/**
 * Boutique d'éclats liés (15/12, `FEATURE_BOUND_SHOP`) : les éclats liés (recyclage des cartes
 * liées) achètent des objets de profil FIXES, jamais un pack ni rien d'aléatoire (règle JONUM).
 * Offres dans le réglage `boundShop.offers` ; visuels du catalogue `shop-cosmetics.ts`, avec des
 * visuels propres à cette boutique (jamais ceux vendus en Octets, qui restent payants).
 */
import { z } from 'zod';
import { shopCosmeticRef, shopOfferError, type ProfileCosmeticKind } from './shop-cosmetics';

export const BOUND_SHOP_KINDS = ['title', 'avatar', 'frame', 'background', 'card_back'] as const;
export type BoundShopKind = (typeof BOUND_SHOP_KINDS)[number];

export const boundShopOfferSchema = z
  .object({
    code: z.string().regex(/^[a-z0-9-]{2,40}$/),
    kind: z.enum(BOUND_SHOP_KINDS),
    /** Code du visuel du catalogue, ou texte du titre. */
    ref: z.string().min(2).max(40),
    name: z.string().min(2).max(60),
    price: z.number().int().min(1).max(1_000_000),
  })
  .strict()
  .refine((o) => !shopOfferError({ kind: o.kind, ref: o.ref }), {
    message: 'Visuel inconnu du catalogue',
  });
export type BoundShopOffer = z.infer<typeof boundShopOfferSchema>;

export const boundShopOffersSchema = z
  .array(boundShopOfferSchema)
  .max(100)
  .refine((list) => new Set(list.map((o) => o.code)).size === list.length, {
    message: 'Deux offres ont le même code',
  });

export const DEFAULT_BOUND_SHOP_OFFERS: BoundShopOffer[] = [
  {
    code: 'titre-recycleur',
    kind: 'title',
    ref: 'Recycleur',
    name: 'Titre « Recycleur »',
    price: 150,
  },
  {
    code: 'titre-tailleur',
    kind: 'title',
    ref: 'Tailleur d’éclats',
    name: 'Titre « Tailleur d’éclats »',
    price: 300,
  },
  {
    code: 'titre-gardien',
    kind: 'title',
    ref: 'Gardien du cristal',
    name: 'Titre « Gardien du cristal »',
    price: 600,
  },
  { code: 'cadre-cristal', kind: 'frame', ref: 'cristal', name: 'Cadre cristal', price: 400 },
  { code: 'cadre-prisme', kind: 'frame', ref: 'prisme', name: 'Cadre prisme', price: 500 },
  { code: 'cadre-facettes', kind: 'frame', ref: 'facettes', name: 'Cadre facettes', price: 600 },
  {
    code: 'fond-poussiere',
    kind: 'background',
    ref: 'poussiere',
    name: 'Fond poussière d’éclats',
    price: 500,
  },
  { code: 'fond-mine', kind: 'background', ref: 'mine', name: 'Fond mine de cristal', price: 600 },
  { code: 'dos-cristal', kind: 'card_back', ref: 'cristal', name: 'Dos cristal', price: 800 },
];

/** Cosmétique en base d'une offre (`user_cosmetics`) : même référence que la boutique d'Octets. */
export function boundShopCosmetic(offer: Pick<BoundShopOffer, 'kind' | 'ref'>): {
  ref: string;
  kind: string;
} {
  if (offer.kind === 'title') return { ref: `shop:title:${offer.ref}`, kind: 'title' };
  const k = offer.kind as ProfileCosmeticKind;
  return {
    ref: shopCosmeticRef(k, offer.ref),
    kind: k === 'card_back' ? 'cardBack' : k,
  };
}

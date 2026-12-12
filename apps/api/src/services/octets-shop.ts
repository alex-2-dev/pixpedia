import { and, eq, sql } from 'drizzle-orm';
import { currencyLedger, shopOffers, users, type Db, type Settings } from '@pixpedia/db';
import {
  COSMETIC_KIND_OF,
  parseShopCosmetic,
  shopCosmeticRef,
  type ProfileCosmeticKind,
  type ShopOfferKind,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { featureFor } from './feature-access';

type Exec = Pick<Db, 'execute'>;

/**
 * Boutique d'Octets (chantier B) : objets FIXES, jamais aléatoires (aucun pack), jamais
 * revendables. `pix` : tenue de Pix hors saison (`pix_items.source = 'shop'`) ; `title` : titre
 * de profil (`user_cosmetics`, référence `shop:title:<texte>`, gardée à la remise à zéro) ;
 * `avatar`, `frame`, `background`, `card_back` (12/12) : objets de profil du catalogue shared
 * `shop-cosmetics.ts` (`ref` = code du visuel, cosmétique `shop:<type>:<code>`).
 */
export const DEFAULT_SHOP_OFFERS = [
  {
    code: 'pix-couronne',
    kind: 'pix',
    ref: 'shop_crown',
    name: 'Couronne d’octets (Pix)',
    priceOctets: 300,
  },
  {
    code: 'pix-echarpe-rouge',
    kind: 'pix',
    ref: 'shop_red_scarf',
    name: 'Écharpe rouge (Pix)',
    priceOctets: 200,
  },
  {
    code: 'pix-bandeau-bleu',
    kind: 'pix',
    ref: 'shop_blue_band',
    name: 'Bandeau bleu (Pix)',
    priceOctets: 150,
  },
  {
    code: 'titre-mecene',
    kind: 'title',
    ref: 'Mécène',
    name: 'Titre « Mécène »',
    priceOctets: 100,
  },
  {
    code: 'titre-grand-mecene',
    kind: 'title',
    ref: 'Grand mécène',
    name: 'Titre « Grand mécène »',
    priceOctets: 400,
  },
  // Lot « objets en Octets » (12/12).
  {
    code: 'pix-chapeau-mage',
    kind: 'pix',
    ref: 'shop_wizard_hat',
    name: 'Chapeau de mage (Pix)',
    priceOctets: 250,
  },
  {
    code: 'pix-casque-audio',
    kind: 'pix',
    ref: 'shop_headphones',
    name: 'Casque audio (Pix)',
    priceOctets: 250,
  },
  {
    code: 'pix-noeud-papillon',
    kind: 'pix',
    ref: 'shop_bow_tie',
    name: 'Nœud papillon (Pix)',
    priceOctets: 150,
  },
  { code: 'pix-epee', kind: 'pix', ref: 'shop_sword', name: 'Épée pixel (Pix)', priceOctets: 300 },
  {
    code: 'pix-aura-flammes',
    kind: 'pix',
    ref: 'shop_flame_aura',
    name: 'Aura de flammes (Pix)',
    priceOctets: 500,
  },
  {
    code: 'pix-aura-neon',
    kind: 'pix',
    ref: 'shop_neon_aura',
    name: 'Aura néon (Pix)',
    priceOctets: 500,
  },
  { code: 'cadre-rune', kind: 'frame', ref: 'rune', name: 'Cadre rune', priceOctets: 150 },
  { code: 'cadre-or', kind: 'frame', ref: 'or', name: 'Cadre doré', priceOctets: 250 },
  { code: 'cadre-braise', kind: 'frame', ref: 'braise', name: 'Cadre braise', priceOctets: 250 },
  { code: 'cadre-damier', kind: 'frame', ref: 'damier', name: 'Cadre damier', priceOctets: 200 },
  {
    code: 'cadre-pointille',
    kind: 'frame',
    ref: 'pointille',
    name: 'Cadre pointillé',
    priceOctets: 150,
  },
  { code: 'cadre-neon', kind: 'frame', ref: 'neon', name: 'Cadre néon (animé)', priceOctets: 400 },
  {
    code: 'cadre-arc-en-ciel',
    kind: 'frame',
    ref: 'arc-en-ciel',
    name: 'Cadre arc-en-ciel (animé)',
    priceOctets: 450,
  },
  {
    code: 'fond-grille',
    kind: 'background',
    ref: 'grille',
    name: 'Fond grille rétro',
    priceOctets: 200,
  },
  {
    code: 'fond-nuit',
    kind: 'background',
    ref: 'nuit',
    name: 'Fond nuit étoilée (animé)',
    priceOctets: 350,
  },
  {
    code: 'fond-crt',
    kind: 'background',
    ref: 'crt',
    name: 'Fond écran cathodique',
    priceOctets: 250,
  },
  {
    code: 'fond-arcade',
    kind: 'background',
    ref: 'arcade',
    name: 'Fond sol d’arcade',
    priceOctets: 250,
  },
  {
    code: 'fond-vitesse',
    kind: 'background',
    ref: 'vitesse',
    name: 'Fond bandes de vitesse',
    priceOctets: 250,
  },
  {
    code: 'fond-circuit',
    kind: 'background',
    ref: 'circuit',
    name: 'Fond circuit imprimé',
    priceOctets: 300,
  },
  {
    code: 'fond-aurore',
    kind: 'background',
    ref: 'aurore',
    name: 'Fond aurore (animé)',
    priceOctets: 400,
  },
  {
    code: 'avatar-fantome',
    kind: 'avatar',
    ref: 'fantome',
    name: 'Avatar fantôme qui flotte',
    priceOctets: 300,
  },
  {
    code: 'avatar-coeur',
    kind: 'avatar',
    ref: 'coeur',
    name: 'Avatar cœur qui bat',
    priceOctets: 300,
  },
  {
    code: 'avatar-piece',
    kind: 'avatar',
    ref: 'piece',
    name: 'Avatar pièce qui tourne',
    priceOctets: 350,
  },
  {
    code: 'avatar-manette',
    kind: 'avatar',
    ref: 'manette',
    name: 'Avatar manette qui clignote',
    priceOctets: 300,
  },
  {
    code: 'avatar-flamme',
    kind: 'avatar',
    ref: 'flamme',
    name: 'Avatar flamme vive',
    priceOctets: 350,
  },
  {
    code: 'avatar-envahisseur',
    kind: 'avatar',
    ref: 'envahisseur',
    name: 'Avatar envahisseur',
    priceOctets: 350,
  },
  {
    code: 'dos-minuit',
    kind: 'card_back',
    ref: 'minuit',
    name: 'Dos de carte minuit',
    priceOctets: 400,
  },
  {
    code: 'dos-braise',
    kind: 'card_back',
    ref: 'braise',
    name: 'Dos de carte braise',
    priceOctets: 400,
  },
  {
    code: 'dos-foret',
    kind: 'card_back',
    ref: 'foret',
    name: 'Dos de carte forêt',
    priceOctets: 400,
  },
  {
    code: 'dos-parchemin',
    kind: 'card_back',
    ref: 'parchemin',
    name: 'Dos de carte parchemin',
    priceOctets: 400,
  },
  {
    code: 'dos-crt',
    kind: 'card_back',
    ref: 'crt',
    name: 'Dos de carte cathodique',
    priceOctets: 450,
  },
  {
    code: 'dos-circuit',
    kind: 'card_back',
    ref: 'circuit',
    name: 'Dos de carte circuit',
    priceOctets: 450,
  },
] as const satisfies readonly {
  code: string;
  kind: ShopOfferKind;
  ref: string;
  name: string;
  priceOctets: number;
}[];

/** Offres de départ ajoutées si absentes (jamais d'écrasement : le dashboard les gère). */
export async function seedShopOffers(db: Exec): Promise<number> {
  let added = 0;
  for (const o of DEFAULT_SHOP_OFFERS) {
    const { rows } = await db.execute(sql`
      insert into shop_offers (code, kind, ref, name, price_octets)
      values (${o.code}, ${o.kind}, ${o.ref}, ${o.name}, ${o.priceOctets})
      on conflict (code) do nothing returning id
    `);
    added += rows.length;
  }
  return added;
}

const titleRef = (text: string) => `shop:title:${text}`;

/** Cosmétique en base d'une offre d'objet de profil ou de titre (`null` pour une tenue de Pix). */
export function offerCosmetic(kind: string, ref: string): { ref: string; kind: string } | null {
  if (kind === 'title') return { ref: titleRef(ref), kind: 'title' };
  if (kind === 'pix') return null;
  const k = kind as ProfileCosmeticKind;
  return { ref: shopCosmeticRef(k, ref), kind: COSMETIC_KIND_OF[k] };
}

/** En vente maintenant : active et dans ses dates. */
const onSale = (now: Date) => sql`o.active
  and (o.available_from is null or o.available_from <= ${now.toISOString()}::timestamptz)
  and (o.available_until is null or o.available_until > ${now.toISOString()}::timestamptz)`;

/** Offres en vente, avec ce que le joueur possède déjà. */
export async function listOffers(db: Db, userId: number, now: Date = new Date()) {
  const { rows } = await db.execute<{
    code: string;
    kind: ShopOfferKind;
    ref: string;
    name: string;
    price_octets: number;
    available_until: string | null;
    pix_owned: boolean;
    grid: string[] | null;
    slot: string | null;
  }>(sql`
    select o.code, o.kind, o.ref, o.name, o.price_octets, o.available_until,
      o.kind = 'pix' and exists (select 1 from user_pix_items u join pix_items i on i.id = u.item_id
        where u.user_id = ${userId} and i.code = o.ref) as pix_owned,
      (select i.grid from pix_items i where o.kind = 'pix' and i.code = o.ref) as grid,
      (select i.slot from pix_items i where o.kind = 'pix' and i.code = o.ref) as slot
    from shop_offers o where ${onSale(now)} order by o.price_octets, o.code
  `);
  const { rows: cos } = await db.execute<{ cosmetic_ref: string }>(
    sql`select cosmetic_ref from user_cosmetics where user_id = ${userId}`,
  );
  const mine = new Set(cos.map((c) => c.cosmetic_ref));
  const [user] = await db.select({ octets: users.octets }).from(users).where(eq(users.id, userId));
  return {
    octets: user?.octets ?? 0,
    offers: rows.flatMap((r) => {
      const c = offerCosmetic(r.kind, r.ref);
      // Visuel disparu du catalogue (code supprimé) : l'offre n'est pas montrée.
      if (c && r.kind !== 'title' && !parseShopCosmetic(c.ref)) return [];
      return [
        {
          code: r.code,
          kind: r.kind,
          name: r.name,
          price: r.price_octets,
          owned: c ? mine.has(c.ref) : r.pix_owned,
          until: r.available_until,
          ...(r.kind === 'pix'
            ? { pix: { code: r.ref, slot: r.slot, grid: r.grid } }
            : r.kind === 'title'
              ? { title: r.ref }
              : { ref: c!.ref }),
        },
      ];
    }),
  };
}

/**
 * Achat d'une offre en Octets, en une transaction : solde suffisant, compte non bloqué, objet
 * pas déjà possédé ; attribution, débit et journal `spend`. Jamais de pack ni de hasard.
 */
export async function buyOffer(
  db: Db,
  settings: Settings,
  userId: number,
  code: string,
  now: Date,
) {
  if (!(await featureFor(db, settings, userId, 'FEATURE_PAYMENTS'))) {
    throw new ApiError(404, 'feature_disabled');
  }
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ octets: users.octets, blockedAt: users.paymentsBlockedAt })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [offer] = await tx
      .select()
      .from(shopOffers)
      .where(and(eq(shopOffers.code, code), eq(shopOffers.active, true)));
    if (!offer) throw new ApiError(404, 'offer_not_found');
    // Hors de ses dates de vente : comme une offre retirée.
    if (
      (offer.availableFrom && offer.availableFrom > now) ||
      (offer.availableUntil && offer.availableUntil <= now)
    )
      throw new ApiError(404, 'offer_not_found');
    if (user.blockedAt || user.octets < 0) throw new ApiError(409, 'blocked');
    if (user.octets < offer.priceOctets) throw new ApiError(409, 'not_enough_octets');
    if (offer.kind === 'pix') {
      const { rows } = await tx.execute<{ id: number }>(sql`
        insert into user_pix_items (user_id, item_id, obtained_at)
        select ${userId}, i.id, ${now.toISOString()}::timestamptz from pix_items i
        where i.code = ${offer.ref} and i.source = 'shop'
        on conflict do nothing returning item_id as id
      `);
      if (!rows.length) {
        const { rows: exists } = await tx.execute(
          sql`select 1 from pix_items where code = ${offer.ref} and source = 'shop'`,
        );
        throw new ApiError(409, exists.length ? 'offer_already_owned' : 'offer_not_found');
      }
    } else {
      const c = offerCosmetic(offer.kind, offer.ref)!;
      if (offer.kind !== 'title' && !parseShopCosmetic(c.ref))
        throw new ApiError(404, 'offer_not_found');
      const { rows } = await tx.execute(sql`
        insert into user_cosmetics (user_id, cosmetic_ref, kind, obtained_at)
        values (${userId}, ${c.ref}, ${c.kind}, ${now.toISOString()}::timestamptz)
        on conflict do nothing returning user_id
      `);
      if (!rows.length) throw new ApiError(409, 'offer_already_owned');
    }
    const [after] = await tx
      .update(users)
      .set({ octets: sql`${users.octets} - ${offer.priceOctets}` })
      .where(eq(users.id, userId))
      .returning({ octets: users.octets });
    await tx.insert(currencyLedger).values({
      userId,
      currency: 'octets',
      delta: -offer.priceOctets,
      reason: 'spend',
      refId: offer.id,
      externalRef: offer.code,
      createdAt: now,
    });
    return { octets: after!.octets, code: offer.code };
  });
}

/**
 * Dos de carte décoratif choisi par le joueur, seulement s'il le possède. Montré sur ses
 * cartes découvertes, jamais à l'ouverture d'un pack (anti-fuite).
 */
export async function cardBackOf(db: Db, userId: number): Promise<string | null> {
  const { rows } = await db.execute<{ ref: string }>(sql`
    select p.card_back_ref as ref from user_profiles p
    join user_cosmetics c on c.user_id = p.user_id and c.cosmetic_ref = p.card_back_ref
    where p.user_id = ${userId}
  `);
  return rows[0]?.ref ?? null;
}

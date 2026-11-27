import { and, eq, sql } from 'drizzle-orm';
import { currencyLedger, shopOffers, users, type Db, type Settings } from '@pixpedia/db';
import { ApiError } from '../errors';
import { featureFor } from './feature-access';

type Exec = Pick<Db, 'execute'>;

/**
 * Boutique d'Octets (chantier B) : objets FIXES, jamais aléatoires (aucun pack), jamais
 * revendables. `pix` : tenue de Pix hors saison (`pix_items.source = 'shop'`) ; `title` : titre
 * de profil (`user_cosmetics`, référence `shop:title:<texte>`, gardée à la remise à zéro).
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
] as const;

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

/** Offres actives, avec ce que le joueur possède déjà. */
export async function listOffers(db: Db, userId: number) {
  const { rows } = await db.execute<{
    code: string;
    kind: 'pix' | 'title';
    ref: string;
    name: string;
    price_octets: number;
    owned: boolean;
    grid: string[] | null;
    slot: string | null;
  }>(sql`
    select o.code, o.kind, o.ref, o.name, o.price_octets,
      case o.kind
        when 'pix' then exists (select 1 from user_pix_items u join pix_items i on i.id = u.item_id
                                where u.user_id = ${userId} and i.code = o.ref)
        else exists (select 1 from user_cosmetics c where c.user_id = ${userId} and c.cosmetic_ref = 'shop:title:' || o.ref)
      end as owned,
      (select i.grid from pix_items i where o.kind = 'pix' and i.code = o.ref) as grid,
      (select i.slot from pix_items i where o.kind = 'pix' and i.code = o.ref) as slot
    from shop_offers o where o.active order by o.price_octets, o.code
  `);
  const [user] = await db.select({ octets: users.octets }).from(users).where(eq(users.id, userId));
  return {
    octets: user?.octets ?? 0,
    offers: rows.map((r) => ({
      code: r.code,
      kind: r.kind,
      name: r.name,
      price: r.price_octets,
      owned: r.owned,
      ...(r.kind === 'pix' ? { pix: { code: r.ref, slot: r.slot, grid: r.grid } } : { title: r.ref }),
    })),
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
      const { rows } = await tx.execute(sql`
        insert into user_cosmetics (user_id, cosmetic_ref, kind, obtained_at)
        values (${userId}, ${titleRef(offer.ref)}, 'title', ${now.toISOString()}::timestamptz)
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

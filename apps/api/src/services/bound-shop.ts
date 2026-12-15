import { eq, sql } from 'drizzle-orm';
import { currencyLedger, users, type Db, type Settings } from '@pixpedia/db';
import { boundShopCosmetic } from '@pixpedia/shared';
import { ApiError } from '../errors';
import { featureFor } from './feature-access';

/**
 * Boutique d'éclats liés (15/12, `FEATURE_BOUND_SHOP`) : objets de profil FIXES (titres,
 * cadres, fonds, dos de carte) payés en éclats liés. Jamais de pack ni de hasard (règle JONUM :
 * les éclats liés n'achètent jamais un pack). Offres dans le réglage `boundShop.offers`.
 */
export async function listBoundShop(db: Db, settings: Settings, userId: number) {
  if (!(await featureFor(db, settings, userId, 'FEATURE_BOUND_SHOP'))) {
    throw new ApiError(404, 'feature_disabled');
  }
  const offers = (await settings.economy(null))['boundShop.offers'];
  const { rows } = await db.execute<{ cosmetic_ref: string }>(
    sql`select cosmetic_ref from user_cosmetics where user_id = ${userId}`,
  );
  const mine = new Set(rows.map((r) => r.cosmetic_ref));
  const [user] = await db
    .select({ boundShards: users.boundShards })
    .from(users)
    .where(eq(users.id, userId));
  return {
    boundShards: user?.boundShards ?? 0,
    offers: offers.map((o) => {
      const c = boundShopCosmetic(o);
      return {
        code: o.code,
        kind: o.kind,
        name: o.name,
        price: o.price,
        owned: mine.has(c.ref),
        ...(o.kind === 'title' ? { title: o.ref } : { ref: c.ref }),
      };
    }),
  };
}

/** Achat en une transaction : solde verrouillé, objet pas déjà possédé, débit et journal. */
export async function buyBoundShopOffer(
  db: Db,
  settings: Settings,
  userId: number,
  code: string,
  now: Date,
) {
  if (!(await featureFor(db, settings, userId, 'FEATURE_BOUND_SHOP'))) {
    throw new ApiError(404, 'feature_disabled');
  }
  const offer = (await settings.economy(null))['boundShop.offers'].find((o) => o.code === code);
  if (!offer) throw new ApiError(404, 'offer_not_found');
  const c = boundShopCosmetic(offer);
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ boundShards: users.boundShards })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    if (user.boundShards < offer.price) throw new ApiError(409, 'not_enough_bound_shards');
    const { rows } = await tx.execute(sql`
      insert into user_cosmetics (user_id, cosmetic_ref, kind, obtained_at)
      values (${userId}, ${c.ref}, ${c.kind}, ${now.toISOString()}::timestamptz)
      on conflict do nothing returning user_id
    `);
    if (!rows.length) throw new ApiError(409, 'offer_already_owned');
    const [after] = await tx
      .update(users)
      .set({ boundShards: sql`${users.boundShards} - ${offer.price}` })
      .where(eq(users.id, userId))
      .returning({ boundShards: users.boundShards });
    await tx.insert(currencyLedger).values({
      userId,
      currency: 'bound_shards',
      delta: -offer.price,
      reason: 'bound_shop',
      externalRef: offer.code,
      createdAt: now,
    });
    return { boundShards: after!.boundShards, code: offer.code };
  });
}

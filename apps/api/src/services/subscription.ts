import { and, desc, eq, gte, sql } from 'drizzle-orm';
import {
  packOpenings,
  packTypes,
  subscriptions,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  SUBSCRIBER_PACK_CODE,
  SUBSCRIPTION_NAME,
  SUBSCRIPTION_WAIVER_TEXT,
  PARENTAL_CONSENT_TEXT,
  rarityRank,
  showcaseSizeFor,
  startOfParisDay,
  subscriptionActive,
  subscriptionBlocksNew,
  type SlotOdds,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { drawStandardCards } from './collection-pack';
import { logStandardDraw } from './draw-log';
import { featureFor } from './feature-access';
import type { DrawnCard, OpenPackResult } from './open-pack';
import type { StripeGateway } from './stripe';

type Exec = Pick<Db, 'select' | 'execute'>;

/**
 * Abonnement Pixpedia+ côté joueur (12/12) : état, résiliation en fin de période (et reprise),
 * portail Stripe (carte, factures), avantages (`isSubscriber`) et pack abonné quotidien. Le
 * paiement et le crédit des Octets restent dans `services/payments.ts` (webhook signé).
 */

/** Dernier abonnement du joueur (le plus récent). */
async function latest(db: Exec, userId: number) {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);
  return row ?? null;
}

/** Avantages Pixpedia+ actifs (période payée en cours), quel que soit le lot. */
export async function isSubscriber(db: Exec, userId: number | null | undefined, now: Date) {
  if (!userId) return false;
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from subscriptions
    where user_id = ${userId} and paid_until > ${now.toISOString()}::timestamptz
      and status not in ('incomplete', 'incomplete_expired')
  `);
  return rows[0]!.n > 0;
}

/** Abonnés parmi une liste de joueurs (badges d'une liste). */
export async function subscribersAmong(db: Exec, ids: number[], now: Date) {
  if (!ids.length) return new Set<number>();
  const { rows } = await db.execute<{ user_id: number }>(sql`
    select distinct user_id from subscriptions
    where user_id = any(${sql.param(ids)}::int[]) and paid_until > ${now.toISOString()}::timestamptz
      and status not in ('incomplete', 'incomplete_expired')
  `);
  return new Set(rows.map((r) => r.user_id));
}

/** Taille de la vitrine du joueur (6, ou celle des abonnés). */
export async function showcaseSizeOf(db: Exec, settings: Settings, userId: number, now: Date) {
  return showcaseSizeFor(await isSubscriber(db, userId, now), await settings.economy(null));
}

/** Pack abonné du jour encore à ouvrir ? (lot ouvert ou admin, abonné, pas encore ouvert). */
export async function subscriberPackAvailable(
  db: Exec,
  settings: Settings,
  userId: number,
  now: Date,
): Promise<boolean> {
  if (!(await featureFor(db, settings, userId, 'FEATURE_SUBSCRIBER_PACK'))) return false;
  if (!(await isSubscriber(db, userId, now))) return false;
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from pack_openings o
    join pack_types t on t.id = o.pack_type_id and t.code = ${SUBSCRIBER_PACK_CODE}
    where o.user_id = ${userId} and o.opened_at >= ${startOfParisDay(now).toISOString()}::timestamptz
  `);
  return rows[0]!.n === 0;
}

/** État affiché sur la page Pixpedia+. */
export async function subscriptionView(
  deps: { db: Db; settings: Settings; gateway: StripeGateway | null; now: () => Date },
  userId: number,
) {
  const now = deps.now();
  const eco = await deps.settings.economy(null);
  const row = await latest(deps.db, userId);
  const active = subscriptionActive(row, now);
  return {
    name: SUBSCRIPTION_NAME,
    available: !!deps.gateway,
    priceCents: eco.subscription.priceCents,
    monthlyOctets: eco.subscription.monthlyOctets,
    showcaseSize: eco.subscription.showcaseSize,
    dailyPackCards: eco.subscription.dailyPackCards,
    /** Le pack abonné est-il proposé (lot ouvert, ou aperçu admin) ? */
    dailyPack: await featureFor(deps.db, deps.settings, userId, 'FEATURE_SUBSCRIBER_PACK'),
    active,
    subscription: row
      ? {
          status: row.status,
          paidUntil: row.paidUntil,
          cancelAtPeriodEnd: row.cancelAtPeriodEnd,
          /** Un abonnement vivant chez Stripe (on ne peut pas en prendre un second). */
          live: subscriptionBlocksNew(row.status),
          canManage: !!row.stripeCustomerId,
        }
      : null,
    texts: { waiver: SUBSCRIPTION_WAIVER_TEXT, parentalConsent: PARENTAL_CONSENT_TEXT },
  };
}

/** Résilier (fin de période) ou reprendre un abonnement résilié qui court encore. */
export async function setSubscriptionCancel(
  deps: { db: Db; gateway: StripeGateway | null; now: () => Date },
  userId: number,
  cancel: boolean,
) {
  if (!deps.gateway) throw new ApiError(409, 'payments_unavailable');
  const row = await latest(deps.db, userId);
  if (!row || !subscriptionBlocksNew(row.status)) throw new ApiError(409, 'no_subscription');
  let info;
  try {
    info = await deps.gateway.setCancelAtPeriodEnd(row.stripeSubscriptionId, cancel);
  } catch {
    throw new ApiError(502, 'payment_provider_error');
  }
  // Recopié tout de suite (le webhook `customer.subscription.updated` confirmera).
  await deps.db
    .update(subscriptions)
    .set({ status: info.status, cancelAtPeriodEnd: info.cancelAtPeriodEnd, updatedAt: deps.now() })
    .where(eq(subscriptions.id, row.id));
  return { cancelAtPeriodEnd: info.cancelAtPeriodEnd, paidUntil: row.paidUntil };
}

/** Portail client Stripe : changer de carte, voir et télécharger ses factures. */
export async function subscriptionPortal(
  deps: { db: Db; gateway: StripeGateway | null; publicUrl: string },
  userId: number,
) {
  if (!deps.gateway) throw new ApiError(409, 'payments_unavailable');
  const row = await latest(deps.db, userId);
  if (!row?.stripeCustomerId) throw new ApiError(409, 'no_subscription');
  try {
    return {
      url: await deps.gateway.portalUrl(
        row.stripeCustomerId,
        `${deps.publicUrl.replace(/\/$/, '')}/abonnement`,
      ),
    };
  } catch {
    throw new ApiError(502, 'payment_provider_error');
  }
}

/**
 * Pack abonné quotidien (`FEATURE_SUBSCRIBER_PACK`) : un par jour (heure de Paris) tant que
 * l'abonnement court, `subscription.dailyPackCards` cartes aux taux du pack classique, **toutes
 * liées** (règle JONUM : payé + hasard ⇒ jamais revendable). Tirage privé jusqu'à la révélation.
 */
export async function openSubscriberPack(
  deps: { db: Db; settings: Settings; randomInt: (max: number) => number; now: () => Date },
  userId: number,
  idempotencyKey: string,
): Promise<OpenPackResult> {
  const { db, randomInt } = deps;
  const now = deps.now();
  if (!(await featureFor(db, deps.settings, userId, 'FEATURE_SUBSCRIBER_PACK')))
    throw new ApiError(404, 'not_found');
  return db.transaction(async (tx) => {
    // Verrou du compte : deux ouvertures simultanées ne passent pas la limite du jour ensemble.
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw new ApiError(401, 'unauthenticated');
    const [type] = await tx
      .select()
      .from(packTypes)
      .where(eq(packTypes.code, SUBSCRIBER_PACK_CODE));
    if (!type) throw new ApiError(404, 'pack_type_not_found');
    const base = {
      packsAvailable: user.packsAvailable,
      nextPackAt: null,
      pityCounter: user.pityCounter,
      shards: user.shards,
    };
    const [previous] = await tx
      .select()
      .from(packOpenings)
      .where(and(eq(packOpenings.userId, userId), eq(packOpenings.idempotencyKey, idempotencyKey)));
    if (previous) {
      return {
        ...base,
        openingId: previous.id,
        cards: previous.cards as DrawnCard[],
        revealedCount: previous.revealedCount,
        replayed: true,
      };
    }
    if (!(await isSubscriber(tx, userId, now))) throw new ApiError(409, 'not_subscriber');
    const [today] = await tx
      .select({ id: packOpenings.id })
      .from(packOpenings)
      .where(
        and(
          eq(packOpenings.userId, userId),
          eq(packOpenings.packTypeId, type.id),
          gte(packOpenings.openedAt, startOfParisDay(now)),
        ),
      )
      .limit(1);
    if (today) throw new ApiError(409, 'subscriber_pack_used');
    const eco = await deps.settings.economy(null);
    const size = eco.subscription.dailyPackCards;
    const odds = eco['classicPack.odds'] as SlotOdds;
    const drawn = await drawStandardCards(tx, {
      size,
      odds,
      guaranteedRarity: 'starter',
      excluded: new Set(),
      randomInt,
    });
    const { rows: ownedRows } = await tx.execute<{ card_id: number }>(sql`
      select distinct card_id from user_cards
      where user_id = ${userId} and season_id is null
        and card_id = any(${sql.param(drawn.map((d) => d.cardId))}::int[])
    `);
    const owned = new Set(ownedRows.map((r) => r.card_id));
    const cards: DrawnCard[] = drawn
      .map((d) => ({
        cardId: d.cardId,
        gameId: d.gameId,
        rarity: d.rarity,
        finish: 'normal' as const,
        isBound: true,
        // Variante VIP (12/12, maquette d'origine) : cadre or, toujours liée.
        vip: true,
        isNew: !owned.has(d.cardId),
      }))
      .sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity));
    const [opening] = await tx
      .insert(packOpenings)
      .values({ userId, packTypeId: type.id, idempotencyKey, cards, openedAt: now })
      .returning({ id: packOpenings.id });
    // Journal du tirage (audit A3), dans la transaction.
    await logStandardDraw(tx, {
      openingId: opening!.id,
      userId,
      packTypeId: type.id,
      category: 'abonné',
      odds,
      size,
      guaranteed: 'starter',
      result: drawn.map((d) => d.rarity),
      now,
    });
    return { ...base, openingId: opening!.id, cards, revealedCount: 0, replayed: false };
  });
}

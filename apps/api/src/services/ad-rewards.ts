import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { adRewards, users, type Db, type Settings } from '@pixpedia/db';
import { canStartRewarded, parisDayKey, rewardClaimCheck } from '@pixpedia/shared';
import { ApiError } from '../errors';
import { featureFor } from './feature-access';
import { groupIds } from './linked-accounts';

type Exec = Pick<Db, 'execute'>;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Pubs récompensées déjà versées aujourd'hui (heure de Paris) à tout le groupe de comptes liés. */
async function claimedToday(db: Exec, ids: number[], day: string) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ad_rewards
    where user_id = any(${sql.param(ids)}::int[]) and day = ${day} and claimed_at is not null
  `);
  return rows[0]!.n;
}

/** Jetons non utilisés tolérés par joueur sur 10 minutes (pubs fermées, essais). */
const MAX_PENDING_TOKENS = 3;

async function assertOpen(db: Db, settings: Settings, userId: number, configured: boolean) {
  // Mêmes conditions que /ads/config : pubs configurées (jamais en prod sans code réseau).
  if (!configured) throw new ApiError(404, 'feature_disabled');
  const ok =
    (await featureFor(db, settings, userId, 'FEATURE_ADS')) &&
    (await featureFor(db, settings, userId, 'FEATURE_REWARDED_ADS'));
  if (!ok) throw new ApiError(404, 'feature_disabled');
}

/**
 * Pub récompensée (chantier C1.4) : jeton à usage unique délivré AVANT la pub, si le groupe
 * de comptes liés n'a pas atteint son plafond du jour. Seul le hachage est gardé.
 */
export async function startRewarded(
  db: Db,
  settings: Settings,
  userId: number,
  now: Date,
  configured: boolean,
) {
  await assertOpen(db, settings, userId, configured);
  const rule = (await settings.economy(null))['ads.rewarded'];
  const day = parisDayKey(now);
  const ids = await groupIds(db, userId);
  const done = await claimedToday(db, ids, day);
  if (!canStartRewarded(done, rule.perDay)) throw new ApiError(409, 'rewarded_daily_limit');
  const { rows: pending } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ad_rewards
    where user_id = ${userId} and claimed_at is null
      and created_at > ${new Date(now.getTime() - 600_000).toISOString()}::timestamptz
  `);
  if (pending[0]!.n >= MAX_PENDING_TOKENS) throw new ApiError(429, 'rewarded_too_many');
  const token = randomBytes(24).toString('base64url');
  await db.insert(adRewards).values({ userId, tokenHash: hash(token), day, createdAt: now });
  return { token, left: rule.perDay - done, minSeconds: rule.minSeconds };
}

/**
 * Récompense après l'événement `rewardedSlotGranted` : jeton du joueur, non consommé, ni trop
 * tôt ni expiré, plafond du groupe revérifié (comptes verrouillés dans l'ordre) ; +1 pack
 * classique au stock (au-delà du maximum si besoin, cartes libres : pack gratuit).
 * Limite connue (relecture de sécurité, choix validé le 27/11) : sur le web, Google n'offre
 * pas de vérification côté serveur ; la récompense reste petite et plafonnée.
 */
export async function claimRewarded(
  db: Db,
  settings: Settings,
  userId: number,
  token: string,
  now: Date,
  configured: boolean,
) {
  await assertOpen(db, settings, userId, configured);
  const rule = (await settings.economy(null))['ads.rewarded'];
  return db.transaction(async (tx) => {
    const ids = await groupIds(tx, userId);
    await tx.execute(
      sql`select id from users where id = any(${sql.param(ids)}::int[]) order by id for update`,
    );
    const [row] = await tx
      .select()
      .from(adRewards)
      .where(
        and(
          eq(adRewards.tokenHash, hash(token)),
          eq(adRewards.userId, userId),
          isNull(adRewards.claimedAt),
        ),
      )
      .for('update');
    if (!row) throw new ApiError(409, 'rewarded_invalid_token');
    const check = rewardClaimCheck(row.createdAt, now, rule.minSeconds);
    if (check === 'too_early') throw new ApiError(409, 'rewarded_too_early');
    if (check === 'expired') throw new ApiError(409, 'rewarded_expired');
    if (!canStartRewarded(await claimedToday(tx, ids, row.day), rule.perDay))
      throw new ApiError(409, 'rewarded_daily_limit');
    await tx.update(adRewards).set({ claimedAt: now }).where(eq(adRewards.id, row.id));
    const [u] = await tx
      .update(users)
      .set({ packsAvailable: sql`${users.packsAvailable} + 1` })
      .where(eq(users.id, userId))
      .returning({ packsAvailable: users.packsAvailable });
    return { packsAvailable: u!.packsAvailable };
  });
}

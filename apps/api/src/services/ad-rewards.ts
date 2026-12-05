import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { adRewards, users, type Db, type Settings } from '@pixpedia/db';
import {
  canStartRewarded,
  parisDayKey,
  rewardClaimCheck,
  rewardedCap,
  type AdRewardKind,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { featureFor } from './feature-access';
import { groupIds } from './linked-accounts';

type Exec = Pick<Db, 'execute'>;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Pubs récompensées d'un type déjà versées aujourd'hui (heure de Paris) au groupe de comptes liés. */
async function claimedToday(db: Exec, ids: number[], day: string, kind: AdRewardKind) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ad_rewards
    where user_id = any(${sql.param(ids)}::int[]) and day = ${day} and kind = ${kind}
      and claimed_at is not null
  `);
  return rows[0]!.n;
}

/** Relances de mission gagnées en pub aujourd'hui par ce compte (missions du jour). */
export async function adRerollsToday(db: Exec, userId: number, day: string) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ad_rewards
    where user_id = ${userId} and day = ${day} and kind = 'mission_reroll' and claimed_at is not null
  `);
  return rows[0]!.n;
}

/** Éclats de la connexion du jour (0 si pas de connexion versée aujourd'hui). */
async function loginShardsToday(db: Exec, userId: number, day: string) {
  const { rows } = await db.execute<{ shards: number }>(sql`
    select shards from daily_logins where user_id = ${userId} and day = ${day}
  `);
  return rows[0]?.shards ?? 0;
}

/**
 * Stock de packs classiques. Il ne sert qu'à l'affichage (`useful`) : la règle des pubs (27/11)
 * reste 3 packs par jour, quel que soit le stock ; l'accueil ne pousse l'offre que stock vide.
 */
async function classicPacksAvailable(db: Db, userId: number) {
  const [user] = await db
    .select({ packsAvailable: users.packsAvailable })
    .from(users)
    .where(eq(users.id, userId));
  return user?.packsAvailable ?? null;
}

/** Une mission du jour pas réussie ni déjà remplacée : une relance servirait à quelque chose. */
async function hasReplaceableMission(db: Exec, userId: number, day: string) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from user_missions
    where user_id = ${userId} and period = 'day' and period_key = ${day}
      and completed_at is null and not rerolled
  `);
  return rows[0]!.n > 0;
}

/**
 * Ce que le joueur peut encore gagner en pub aujourd'hui, par type (écran d'accueil, missions).
 * `useful` : la récompense servirait maintenant (stock vide, connexion versée ou mission à remplacer).
 */
export async function rewardedStatus(db: Db, settings: Settings, userId: number, now: Date) {
  const rule = (await settings.economy(null))['ads.rewarded'];
  const day = parisDayKey(now);
  const ids = await groupIds(db, userId);
  const packsAvailable = await classicPacksAvailable(db, userId);
  const left = async (kind: AdRewardKind) =>
    Math.max(0, rewardedCap(rule, kind) - (await claimedToday(db, ids, day, kind)));
  const loginShards = await loginShardsToday(db, userId, day);
  return {
    pack: { left: await left('pack'), useful: packsAvailable === 0 },
    mission_reroll: {
      left: await left('mission_reroll'),
      useful: await hasReplaceableMission(db, userId, day),
    },
    login_double: {
      left: await left('login_double'),
      useful: loginShards > 0,
      shards: loginShards,
    },
  };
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
  kind: AdRewardKind = 'pack',
) {
  await assertOpen(db, settings, userId, configured);
  const rule = (await settings.economy(null))['ads.rewarded'];
  const cap = rewardedCap(rule, kind);
  const day = parisDayKey(now);
  const ids = await groupIds(db, userId);
  const done = await claimedToday(db, ids, day, kind);
  if (!canStartRewarded(done, cap)) throw new ApiError(409, 'rewarded_daily_limit');
  // Pas de pub pour rien : la récompense doit servir tout de suite.
  if (kind === 'login_double' && !(await loginShardsToday(db, userId, day)))
    throw new ApiError(409, 'rewarded_unavailable');
  if (kind === 'mission_reroll' && !(await hasReplaceableMission(db, userId, day)))
    throw new ApiError(409, 'rewarded_unavailable');
  const { rows: pending } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ad_rewards
    where user_id = ${userId} and claimed_at is null
      and created_at > ${new Date(now.getTime() - 600_000).toISOString()}::timestamptz
  `);
  if (pending[0]!.n >= MAX_PENDING_TOKENS) throw new ApiError(429, 'rewarded_too_many');
  const token = randomBytes(24).toString('base64url');
  await db.insert(adRewards).values({ userId, tokenHash: hash(token), kind, day, createdAt: now });
  return { token, kind, left: cap - done, minSeconds: rule.minSeconds };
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
    const kind = row.kind as AdRewardKind;
    if (!canStartRewarded(await claimedToday(tx, ids, row.day, kind), rewardedCap(rule, kind)))
      throw new ApiError(409, 'rewarded_daily_limit');
    await tx.update(adRewards).set({ claimedAt: now }).where(eq(adRewards.id, row.id));
    if (kind === 'login_double') {
      // Les éclats de la connexion du jour de la pub, une 2e fois (jamais d'XP).
      const shards = await loginShardsToday(tx, userId, row.day);
      if (!shards) throw new ApiError(409, 'rewarded_unavailable');
      await tx.execute(sql`update users set shards = shards + ${shards} where id = ${userId}`);
      await tx.execute(sql`
        insert into currency_ledger (user_id, currency, delta, reason)
        values (${userId}, 'shards', ${shards}, 'ad_login_double')
      `);
      return { kind, shards };
    }
    // Relance de mission : rien à verser, la relance gagnée est comptée par `adRerollsToday`.
    if (kind === 'mission_reroll') return { kind };
    const [u] = await tx
      .update(users)
      .set({ packsAvailable: sql`${users.packsAvailable} + 1` })
      .where(eq(users.id, userId))
      .returning({ packsAvailable: users.packsAvailable });
    return { kind, packsAvailable: u!.packsAvailable };
  });
}

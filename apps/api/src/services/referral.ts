import { createHash, randomInt } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { referrals, userDevices, users, type Db, type Settings } from '@pixpedia/db';
import { REFERRAL_CODE_RE, makeReferralCode } from '@pixpedia/shared';
import { ApiError } from '../errors';
import { isBlocked, notify } from './community';
import { areLinked } from './linked-accounts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

/**
 * Parrainage (lot 8, `FEATURE_REFERRAL`, §22). Le parrain partage son code ; le filleul le
 * saisit à l'inscription ou dans les 7 jours. Récompenses versées par le job `referrals` après
 * 7 jours d'activité réelle. Aucune récompense en argent ni en coins.
 */

/** Empreinte d'une adresse IP : hachée avec un sel (jamais l'adresse elle-même). */
export const hashIp = (ip: string) =>
  createHash('sha256')
    .update(`${process.env.SESSION_SECRET ?? 'pixpedia'}:${ip}`)
    .digest('hex')
    .slice(0, 32);

/** Empreinte d'appareil envoyée par le navigateur (déjà hachée côté client). */
export async function recordDevice(
  db: Exec,
  userId: number,
  fingerprint: string | undefined,
  now: Date,
) {
  if (!fingerprint || !/^[a-f0-9]{16,64}$/.test(fingerprint)) return;
  await db
    .insert(userDevices)
    .values({ userId, fingerprint, firstSeenAt: now })
    .onConflictDoNothing();
}

/** Code personnel du joueur, créé à la première demande. */
export async function referralCodeOf(db: Db, userId: number): Promise<string> {
  const [u] = await db.select({ code: users.referralCode }).from(users).where(eq(users.id, userId));
  if (u?.code) return u.code;
  for (let i = 0; i < 5; i++) {
    const code = makeReferralCode(randomInt);
    const done = await db
      .update(users)
      .set({ referralCode: code })
      .where(and(eq(users.id, userId), sql`${users.referralCode} is null`))
      .returning({ code: users.referralCode })
      .catch(() => []);
    if (done.length) return done[0]!.code!;
    const [again] = await db
      .select({ code: users.referralCode })
      .from(users)
      .where(eq(users.id, userId));
    if (again?.code) return again.code;
  }
  throw new ApiError(500, 'referral_code');
}

/**
 * Rattache un filleul à son parrain (inscription, ou dans les 7 jours). Le filleul reçoit un
 * pack de bienvenue (cartes liées 30 jours), le parrain est prévenu. Rien d'autre à ce stade.
 */
export async function attachReferral(
  db: Db,
  settings: Settings,
  refereeId: number,
  rawCode: string,
  now: Date,
) {
  const code = rawCode.trim().toUpperCase();
  if (!REFERRAL_CODE_RE.test(code)) throw new ApiError(400, 'referral_invalid');
  const cfg = (await settings.economy(null)).referral;
  const [referee] = await db.select().from(users).where(eq(users.id, refereeId));
  if (!referee) throw new ApiError(401, 'unauthenticated');
  const [referrer] = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.referralCode, code));
  if (!referrer) throw new ApiError(404, 'referral_invalid');
  if (referrer.id === refereeId) throw new ApiError(409, 'referral_self');
  if (now.getTime() - referee.createdAt.getTime() > cfg.chooseWithinDays * 86_400_000) {
    throw new ApiError(409, 'referral_too_late');
  }
  if (await isBlocked(db, referrer.id, refereeId)) throw new ApiError(404, 'referral_invalid');
  // Comptes liés au même Discord : pas de parrainage entre eux (§25.3.1).
  if (await areLinked(db, referrer.id, refereeId)) throw new ApiError(409, 'linked_referral');
  // Pas de parrainage croisé (A parraine B qui parraine A).
  const [cross] = await db
    .select({ id: referrals.id })
    .from(referrals)
    .where(and(eq(referrals.referrerId, refereeId), eq(referrals.refereeId, referrer.id)));
  if (cross) throw new ApiError(409, 'referral_self');
  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(referrals)
      .values({ referrerId: referrer.id, refereeId, createdAt: now })
      .onConflictDoNothing()
      .returning();
    if (!inserted.length) throw new ApiError(409, 'referral_already');
    await tx
      .update(users)
      .set({ welcomePacks: sql`${users.welcomePacks} + 1` })
      .where(eq(users.id, refereeId));
    await notify(tx, referrer.id, 'referral', { step: 'joined', from: referee.username }, now);
  });
  return { referrer: referrer.username };
}

/** Page « Parrainage » : mon code, mes filleuls et leur avancement, mon parrain. */
export async function referralPage(db: Db, settings: Settings, userId: number, now: Date) {
  const cfg = (await settings.economy(null)).referral;
  const code = await referralCodeOf(db, userId);
  const { rows } = await db.execute<{
    username: string;
    status: string;
    created_at: Date;
    validated_at: Date | null;
    collection_at: Date | null;
    days: number;
  }>(sql`
    select u.username, r.status, r.created_at, r.validated_at, r.collection_at,
      (select count(distinct to_char(o.opened_at at time zone 'Europe/Paris', 'YYYY-MM-DD'))::int
         from pack_openings o where o.user_id = r.referee_id) as days
    from referrals r join users u on u.id = r.referee_id
    where r.referrer_id = ${userId} order by r.created_at desc
  `);
  const [mine] = await db
    .execute<{ username: string; status: string }>(
      sql`
    select u.username, r.status from referrals r join users u on u.id = r.referrer_id where r.referee_id = ${userId}
  `,
    )
    .then((x) => x.rows);
  const [me] = await db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  const owed = await db.execute<{ owed: number }>(
    sql`select coalesce(sum(packs_owed), 0)::int as owed from referrals where referrer_id = ${userId}`,
  );
  const validated = rows.filter((r) => r.status === 'validated').length;
  return {
    code,
    rules: {
      activeDays: cfg.activeDays,
      windowDays: cfg.windowDays,
      weeklyReferrerPacks: cfg.weeklyReferrerPacks,
      tiers: cfg.tiers,
    },
    validated,
    packsOwed: owed.rows[0]!.owed,
    referees: rows.map((r) => ({
      username: r.username,
      status: r.status,
      since: r.created_at,
      activeDays: Math.min(r.days, cfg.activeDays),
      validatedAt: r.validated_at,
      collection: !!r.collection_at,
    })),
    referrer: mine ? { username: mine.username, status: mine.status } : null,
    // Le parrain se choisit dans les 7 jours qui suivent l'inscription.
    canChoose:
      !mine && now.getTime() - me!.createdAt.getTime() <= cfg.chooseWithinDays * 86_400_000,
  };
}

/**
 * Pas d'échange ni de vente entre parrain et filleul pendant les 30 premiers jours du filleul
 * (§22.3) : sinon le filleul enverrait ses cartes au parrain.
 */
export async function assertNoReferralTransfer(
  db: Exec,
  settings: Settings,
  a: number,
  b: number,
  now: Date,
) {
  const cfg = (await settings.economy(null)).referral;
  const { rows } = await db.execute<{ created_at: Date }>(sql`
    select u.created_at from referrals r join users u on u.id = r.referee_id
    where (r.referrer_id = ${a} and r.referee_id = ${b}) or (r.referrer_id = ${b} and r.referee_id = ${a})
  `);
  const r = rows[0];
  if (r && now.getTime() - new Date(r.created_at).getTime() < cfg.noTransferDays * 86_400_000) {
    throw new ApiError(409, 'referral_transfer', { days: cfg.noTransferDays });
  }
}

/** Revue manuelle (back-office) : parrainages en attente de décision. */
export async function referralsToReview(db: Db) {
  const { rows } = await db.execute<{
    id: number;
    referrer: string;
    referee: string;
    reason: string | null;
    created_at: Date;
  }>(sql`
    select r.id, a.username as referrer, b.username as referee, r.reason, r.created_at
    from referrals r join users a on a.id = r.referrer_id join users b on b.id = r.referee_id
    where r.status = 'review' order by r.created_at
  `);
  return rows;
}

/** Décision d'un admin : remettre en attente (validation normale) ou refuser. */
export async function reviewReferral(db: Db, adminId: number, id: number, approve: boolean) {
  const done = await db
    .update(referrals)
    .set(
      approve
        ? { status: 'pending', reason: 'reviewed' }
        : { status: 'rejected', reason: 'reviewed' },
    )
    .where(and(eq(referrals.id, id), eq(referrals.status, 'review')))
    .returning();
  if (!done.length) throw new ApiError(404, 'referral_not_found');
  await db.execute(sql`
    insert into moderation_log (admin_id, action, details)
    values (${adminId}, ${approve ? 'referral_approve' : 'referral_reject'}, ${JSON.stringify({ id })}::jsonb)
  `);
}

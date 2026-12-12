import { and, eq, sql } from 'drizzle-orm';
import {
  parisDayKey,
  parisWeekKey,
  referralActive,
  referralRisk,
  referralTiers,
  type ReferralConfig,
} from '@pixpedia/shared';
import type { Db } from './client';
import { referralGrants, referrals, userCosmetics, users, welcomeUnbinds } from './schema';
import type { Settings } from './settings';

const notifySql = (
  userId: number,
  kind: string,
  payload: Record<string, unknown>,
  now: Date,
) => sql`
  insert into notifications (user_id, kind, payload, created_at)
  values (${userId}, ${kind}, ${JSON.stringify(payload)}::jsonb, ${now})
`;

async function grantCosmetic(db: Db, userId: number, ref: string, kind: string, now: Date) {
  await db
    .insert(userCosmetics)
    .values({ userId, cosmeticRef: ref, kind, obtainedAt: now })
    .onConflictDoNothing();
}

/**
 * Validation des filleuls en attente (§22.2, §22.3) : même appareil que le parrain = refus ;
 * trop de filleuls sur la même adresse = revue manuelle ; sinon validé après 7 jours et 5 jours
 * avec un pack ouvert (et e-mail vérifié si la vérification est active). Le filleul reçoit
 * « Recrue », le parrain un pack dû. Première collection du filleul : un 2e pack dû.
 */
async function validatePending(
  db: Db,
  cfg: ReferralConfig,
  emailCheck: boolean,
  now: Date,
  dry: boolean,
) {
  const out = { validated: 0, rejected: 0, review: 0, collections: 0 };
  const { rows } = await db.execute<{
    id: number;
    referrer_id: number;
    referee_id: number;
    status: string;
    reason: string | null;
    created_at: Date;
    signed_up: Date;
    email_ok: boolean;
    shared_device: boolean;
    linked: boolean;
    same_ip: number;
  }>(sql`
    select r.id, r.referrer_id, r.referee_id, r.status, r.reason, r.created_at, u.created_at as signed_up,
      u.email_verified_at is not null as email_ok,
      exists (select 1 from user_devices a join user_devices b on a.fingerprint = b.fingerprint
              where a.user_id = r.referrer_id and b.user_id = r.referee_id) as shared_device,
      exists (select 1 from discord_links a join discord_links b on a.discord_id = b.discord_id
              where a.user_id = r.referrer_id and b.user_id = r.referee_id) as linked,
      (select count(*)::int from referrals r2 join users u2 on u2.id = r2.referee_id
         where r2.referrer_id = r.referrer_id and u2.signup_ip_hash is not null
           and u2.signup_ip_hash = u.signup_ip_hash) as same_ip
    from referrals r join users u on u.id = r.referee_id
    where r.status = 'pending'
  `);
  for (const r of rows) {
    // Comptes liés au même Discord, même après coup (§25.3.1) : refusé.
    if (r.linked) {
      out.rejected++;
      if (!dry) {
        await db
          .update(referrals)
          .set({ status: 'rejected', reason: 'linked' })
          .where(eq(referrals.id, r.id));
      }
      continue;
    }
    // Revu par un admin : on ne repose pas la question de l'adresse (le même appareil reste refusé).
    const risk = referralRisk(cfg, r.shared_device, r.reason === 'reviewed' ? 0 : r.same_ip);
    if (risk !== 'ok') {
      out[risk === 'same_device' ? 'rejected' : 'review']++;
      if (!dry) {
        await db
          .update(referrals)
          .set({ status: risk === 'same_device' ? 'rejected' : 'review', reason: risk })
          .where(eq(referrals.id, r.id));
      }
      continue;
    }
    if (emailCheck && !r.email_ok) continue;
    const { rows: days } = await db.execute<{ day: string }>(sql`
      select distinct to_char(opened_at at time zone 'Europe/Paris', 'YYYY-MM-DD') as day
      from pack_openings where user_id = ${r.referee_id}
    `);
    if (
      !referralActive(
        cfg,
        new Date(r.signed_up),
        days.map((d) => d.day),
        now,
      )
    )
      continue;
    out.validated++;
    if (dry) continue;
    await db.transaction(async (tx) => {
      await tx
        .update(referrals)
        .set({ status: 'validated', validatedAt: now, packsOwed: sql`${referrals.packsOwed} + 1` })
        .where(and(eq(referrals.id, r.id), eq(referrals.status, 'pending')));
      await tx
        .insert(userCosmetics)
        .values({
          userId: r.referee_id,
          cosmeticRef: 'referral:recruit:title',
          kind: 'title',
          obtainedAt: now,
        })
        .onConflictDoNothing();
      await tx.execute(notifySql(r.referee_id, 'referral', { step: 'validated_referee' }, now));
      await tx.execute(notifySql(r.referrer_id, 'referral', { step: 'validated_referrer' }, now));
    });
  }
  // Première collection terminée par un filleul validé : un pack de plus pour le parrain.
  const { rows: sets } = await db.execute<{ id: number; referrer_id: number }>(sql`
    select r.id, r.referrer_id from referrals r
    where r.status = 'validated' and r.collection_at is null
      and exists (
        select 1 from sets s where s.series_id = (select max(id) from series)
          and s.total = (select count(distinct uc.card_id) from user_cards uc
                         join set_cards sc on sc.card_id = uc.card_id and sc.set_id = s.id
                         where uc.user_id = r.referee_id and uc.season_id is null))
  `);
  for (const s of sets) {
    out.collections++;
    if (dry) continue;
    await db
      .update(referrals)
      .set({ collectionAt: now, packsOwed: sql`${referrals.packsOwed} + 1` })
      .where(eq(referrals.id, s.id));
  }
  return out;
}

/** Packs dus aux parrains, au plus `weeklyReferrerPacks` par semaine (le reste attend). */
async function grantOwed(db: Db, cfg: ReferralConfig, now: Date, dry: boolean) {
  const week = parisWeekKey(now);
  const { rows } = await db.execute<{ referrer_id: number; owed: number; granted: number }>(sql`
    select r.referrer_id, sum(r.packs_owed)::int as owed,
      (select count(*)::int from referral_grants g where g.user_id = r.referrer_id and g.week = ${week}) as granted
    from referrals r where r.packs_owed > 0 group by r.referrer_id
  `);
  let n = 0;
  for (const r of rows) {
    const can = Math.min(r.owed, cfg.weeklyReferrerPacks - r.granted);
    for (let i = 0; i < can; i++) {
      n++;
      if (dry) continue;
      await db.transaction(async (tx) => {
        const [one] = await tx
          .execute<{ id: number }>(
            sql`
          select id from referrals where referrer_id = ${r.referrer_id} and packs_owed > 0
          order by id limit 1 for update
        `,
          )
          .then((x) => x.rows);
        if (!one) return;
        await tx
          .update(referrals)
          .set({ packsOwed: sql`${referrals.packsOwed} - 1` })
          .where(eq(referrals.id, one.id));
        await tx
          .update(users)
          .set({ referralPacks: sql`${users.referralPacks} + 1` })
          .where(eq(users.id, r.referrer_id));
        await tx.insert(referralGrants).values({ userId: r.referrer_id, week, grantedAt: now });
        await tx.execute(notifySql(r.referrer_id, 'referral', { step: 'pack' }, now));
      });
    }
  }
  return n;
}

/** Paliers de cosmétiques du parrain (3, 10, 25 filleuls validés), jamais plafonnés. */
async function grantTiers(db: Db, cfg: ReferralConfig, now: Date, dry: boolean) {
  const { rows } = await db.execute<{ referrer_id: number; n: number }>(sql`
    select referrer_id, count(*)::int as n from referrals where status = 'validated' group by referrer_id
  `);
  let n = 0;
  for (const r of rows) {
    for (const t of referralTiers(cfg, r.n)) {
      if (dry) continue;
      await grantCosmetic(
        db,
        r.referrer_id,
        `referral:tier:${t.count}:${t.cosmetic}`,
        t.cosmetic,
        now,
      );
      if (t.title)
        await grantCosmetic(db, r.referrer_id, `referral:tier:${t.count}:title`, 'title', now);
      n++;
    }
  }
  return n;
}

/**
 * Cartes du pack de bienvenue libérées après `welcomeBoundDays` jours : chaque exemplaire lié
 * tiré passe dans la ligne libre de la même carte (même finition, Édition Combat), une fois.
 */
async function unbindWelcome(db: Db, cfg: ReferralConfig, now: Date, dry: boolean) {
  const { rows } = await db.execute<{
    id: number;
    user_id: number;
    cards: { cardId: number; finish: string; combat?: boolean }[];
  }>(sql`
    select o.id, o.user_id, o.cards from pack_openings o join pack_types t on t.id = o.pack_type_id
    where t.code = 'welcome' and o.opened_at <= ${new Date(now.getTime() - cfg.welcomeBoundDays * 86_400_000)}
      and o.revealed_count >= jsonb_array_length(o.cards)
      and not exists (select 1 from welcome_unbinds w where w.opening_id = o.id)
  `);
  if (dry) return rows.length;
  for (const o of rows) {
    await db.transaction(async (tx) => {
      for (const c of o.cards) {
        const { rows: bound } = await tx.execute<{ id: number; quantity: number }>(sql`
          select id, quantity from user_cards
          where user_id = ${o.user_id} and card_id = ${c.cardId} and finish = ${c.finish} and is_bound
            and combat = ${c.combat ?? false} and not vip and event_id is null and season_id is null and not forged
          for update
        `);
        const b = bound[0];
        if (!b) continue; // déjà recyclée en éclats liés : rien à libérer
        if (b.quantity <= 1) await tx.execute(sql`delete from user_cards where id = ${b.id}`);
        else
          await tx.execute(sql`update user_cards set quantity = quantity - 1 where id = ${b.id}`);
        await tx.execute(sql`
          insert into user_cards (user_id, card_id, finish, is_bound, combat, first_obtained_at)
          values (${o.user_id}, ${c.cardId}, ${c.finish}, false, ${c.combat ?? false}, ${now})
          on conflict (user_id, card_id, finish, is_bound, (coalesce(event_id, 0)), forged, (coalesce(season_id, 0)), combat, vip)
          do update set quantity = user_cards.quantity + 1
        `);
      }
      await tx.insert(welcomeUnbinds).values({ openingId: Number(o.id), unboundAt: now });
    });
  }
  return rows.length;
}

/** Job `referrals` (quotidien) : validation, packs dus, paliers, libération des cartes de bienvenue. */
export async function runReferrals(
  db: Db,
  settings: Settings,
  now: Date,
  opts: { dryRun?: boolean } = {},
) {
  if (!(await settings.flags()).FEATURE_REFERRAL) return 'skipped' as const;
  const cfg = (await settings.economy(null)).referral;
  const emailCheck = (await settings.flags()).FEATURE_EMAIL_VERIFICATION;
  const dry = !!opts.dryRun;
  return {
    day: parisDayKey(now),
    ...(await validatePending(db, cfg, emailCheck, now, dry)),
    packs: await grantOwed(db, cfg, now, dry),
    tiers: await grantTiers(db, cfg, now, dry),
    welcomeUnbound: await unbindWelcome(db, cfg, now, dry),
  };
}

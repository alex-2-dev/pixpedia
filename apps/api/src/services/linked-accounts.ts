import { grantPreregRewards } from './preregistration';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  enqueueBotEvent,
  discordAccounts,
  discordLinks,
  linkCooldowns,
  twitchLinks,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  activeCooldown,
  canLinkDiscord,
  canLinkTwitch,
  primaryChangesLeft,
  type LinkedAccountsConfig,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { currentSeason } from './season';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

/**
 * Comptes liés (§25.3.1) : un groupe = les comptes Pixpedia liés à un même Discord (5 au plus),
 * avec un compte principal. Toutes les routes qui touchent à deux joueurs ou à un classement
 * passent par ce module. Règles pures dans shared `linked-accounts.ts`.
 */

export const linkedConfig = async (settings: Settings): Promise<LinkedAccountsConfig> =>
  (await settings.economy(null)).linkedAccounts;

/** Discord du compte et s'il est principal, sinon `null`. */
export async function discordOf(db: Exec, userId: number) {
  const [l] = await db
    .select({ discordId: discordLinks.discordId, isPrimary: discordLinks.isPrimary })
    .from(discordLinks)
    .where(eq(discordLinks.userId, userId));
  return l ?? null;
}

/** Comptes du groupe du joueur, lui compris (`[userId]` s'il n'a pas de Discord). */
export async function groupIds(db: Exec, userId: number): Promise<number[]> {
  const { rows } = await db.execute<{ user_id: number }>(sql`
    select l2.user_id from discord_links l1 join discord_links l2 on l2.discord_id = l1.discord_id
    where l1.user_id = ${userId} order by l2.user_id
  `);
  return rows.length ? rows.map((r) => r.user_id) : [userId];
}

/** Les deux comptes sont-ils liés au même Discord ? */
export async function areLinked(db: Exec, a: number, b: number): Promise<boolean> {
  if (a === b) return false;
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from discord_links l1 join discord_links l2 on l2.discord_id = l1.discord_id
    where l1.user_id = ${a} and l2.user_id = ${b}
  `);
  return rows[0]!.n > 0;
}

/** Refus d'une action entre comptes liés (vente, parrainage). */
export async function assertNotLinked(db: Exec, a: number, b: number, what: 'market' | 'referral') {
  if (await areLinked(db, a, b)) throw new ApiError(409, `linked_${what}`);
}

/** Groupe d'un Discord : comptes (principal d'abord, puis par date de liaison). */
export async function discordGroup(db: Exec, discordId: string) {
  const [account] = await db
    .select()
    .from(discordAccounts)
    .where(eq(discordAccounts.discordId, discordId));
  if (!account) return null;
  const members = await db
    .select({
      userId: discordLinks.userId,
      username: users.username,
      isPrimary: discordLinks.isPrimary,
      linkedAt: discordLinks.linkedAt,
      banned: sql<boolean>`${users.bannedAt} is not null`,
    })
    .from(discordLinks)
    .innerJoin(users, eq(users.id, discordLinks.userId))
    .where(eq(discordLinks.discordId, discordId))
    .orderBy(sql`${discordLinks.isPrimary} desc, ${discordLinks.linkedAt}, ${discordLinks.userId}`);
  return { account, members };
}

/** Changements de principal encore possibles pour ce Discord (Infinity hors saison). */
export async function primaryLeft(
  db: Exec,
  settings: Settings,
  account: { primaryChangedSeasonId: number | null; primaryChanges: number },
  now: Date,
) {
  const season = await currentSeason(db as Db, now);
  return primaryChangesLeft(
    await linkedConfig(settings),
    { seasonId: account.primaryChangedSeasonId, count: account.primaryChanges },
    season?.id ?? null,
  );
}

async function cooldownsFor(db: Exec, where: ReturnType<typeof sql>) {
  return db
    .select({ unlinkedAt: linkCooldowns.unlinkedAt, liftedAt: linkCooldowns.liftedAt })
    .from(linkCooldowns)
    .where(where);
}

/** Ancienne liaison levée en erreur lisible (avec la date de fin du délai). */
function linkError(code: string, until?: Date | null): never {
  throw new ApiError(409, code, until ? { until: until.toISOString() } : undefined);
}

/**
 * Lie le compte au Discord : rejoint le groupe (5 au plus) ou le crée. Le premier compte d'un
 * groupe en est le principal. Transaction avec verrou sur le groupe (deux liaisons en même
 * temps ne dépassent pas la limite).
 */
export async function linkDiscord(
  db: Db,
  settings: Settings,
  userId: number,
  account: { id: string; username: string },
  now: Date,
) {
  const cfg = await linkedConfig(settings);
  await db.transaction(async (tx) => {
    await tx
      .insert(discordAccounts)
      .values({ discordId: account.id, username: account.username, updatedAt: now })
      .onConflictDoUpdate({
        target: discordAccounts.discordId,
        set: { username: account.username, updatedAt: now },
      });
    await tx.execute(
      sql`select 1 from discord_accounts where discord_id = ${account.id} for update`,
    );
    const current = await discordOf(tx, userId);
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(discordLinks)
      .where(eq(discordLinks.discordId, account.id));
    const n = count?.n ?? 0;
    // Délai : ce compte a été délié d'un autre Discord il y a moins de 30 jours.
    const cooldown = activeCooldown(
      cfg,
      await cooldownsFor(
        tx,
        sql`${linkCooldowns.provider} = 'discord' and ${linkCooldowns.userId} = ${userId}
            and ${linkCooldowns.externalId} <> ${account.id}`,
      ),
      now,
    );
    const { rows: peers } = await tx.execute<{ discord_id: string | null }>(sql`
      select l.discord_id from twitch_links t1 join twitch_links t2 on t2.twitch_id = t1.twitch_id
      left join discord_links l on l.user_id = t2.user_id
      where t1.user_id = ${userId} and t2.user_id <> ${userId}
    `);
    const verdict = canLinkDiscord(cfg, {
      discordId: account.id,
      currentDiscordId: current?.discordId ?? null,
      groupSize: n,
      cooldown,
      twitchPeerGroups: peers.map((p) => p.discord_id),
    });
    if (verdict === 'already') return;
    if (verdict) linkError(verdict, verdict === 'link_cooldown' ? cooldown : null);
    await tx
      .insert(discordLinks)
      .values({ discordId: account.id, userId, linkedAt: now, isPrimary: n === 0 });
  });
  // Pré-inscription faite avec ce Discord (retours D1) : récompenses au compte qui le lie.
  await grantPreregRewards(db, settings, userId, { discordId: account.id }, now);
}

/** Lie le Twitch au compte (un par compte, partagé seulement dans un même groupe Discord). */
export async function linkTwitch(
  db: Db,
  settings: Settings,
  userId: number,
  account: { id: string; username: string },
  now: Date,
) {
  const cfg = await linkedConfig(settings);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'twitch:' + account.id}))`);
    const [mine] = await tx.select().from(twitchLinks).where(eq(twitchLinks.userId, userId));
    if (mine?.twitchId === account.id) {
      await tx
        .update(twitchLinks)
        .set({ username: account.username })
        .where(eq(twitchLinks.userId, userId));
      return;
    }
    if (mine) linkError('link_other_group');
    const group = (await discordOf(tx, userId))?.discordId ?? null;
    const { rows: peers } = await tx.execute<{ discord_id: string | null }>(sql`
      select l.discord_id from twitch_links t left join discord_links l on l.user_id = t.user_id
      where t.twitch_id = ${account.id} and t.user_id <> ${userId}
    `);
    // Délai : ce Twitch a été délié d'un autre compte il y a moins de 30 jours.
    const cooldown = activeCooldown(
      cfg,
      await cooldownsFor(
        tx,
        sql`${linkCooldowns.provider} = 'twitch' and ${linkCooldowns.externalId} = ${account.id}
            and ${linkCooldowns.userId} <> ${userId}`,
      ),
      now,
    );
    const verdict = canLinkTwitch({
      group,
      peerGroups: peers.map((p) => p.discord_id),
      cooldown,
    });
    if (verdict) linkError(verdict, verdict === 'link_cooldown' ? cooldown : null);
    await tx
      .insert(twitchLinks)
      .values({ userId, twitchId: account.id, username: account.username, linkedAt: now });
  });
}

/**
 * Délie le Discord du compte : il garde ses cartes, ne pourra pas rejoindre un autre Discord
 * avant 30 jours. Si c'était le principal, le plus ancien compte restant le devient.
 * Renvoie le Discord délié (ou `null`).
 */
export async function unlinkDiscord(db: Db, userId: number, now: Date) {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(discordLinks).where(eq(discordLinks.userId, userId)).returning();
    if (!gone) return null;
    await tx.insert(linkCooldowns).values({
      provider: 'discord',
      externalId: gone.discordId,
      userId,
      unlinkedAt: now,
    });
    await tx
      .update(discordAccounts)
      .set({ botActiveUserId: null, updatedAt: now })
      .where(
        and(
          eq(discordAccounts.discordId, gone.discordId),
          eq(discordAccounts.botActiveUserId, userId),
        ),
      );
    if (gone.isPrimary) {
      await tx.execute(sql`
        update discord_links set is_primary = true where user_id = (
          select user_id from discord_links where discord_id = ${gone.discordId}
          order by linked_at, user_id limit 1)
      `);
    }
    // Dernier compte parti : le Discord n'a plus de groupe.
    await tx.execute(sql`
      delete from discord_accounts a where a.discord_id = ${gone.discordId}
        and not exists (select 1 from discord_links l where l.discord_id = a.discord_id)
    `);
    return gone.discordId;
  });
}

export async function unlinkTwitch(db: Db, userId: number, now: Date) {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(twitchLinks).where(eq(twitchLinks.userId, userId)).returning();
    if (!gone) return null;
    await tx
      .insert(linkCooldowns)
      .values({ provider: 'twitch', externalId: gone.twitchId, userId, unlinkedAt: now });
    return gone.twitchId;
  });
}

/**
 * Change le compte principal du groupe : une fois par saison pour le joueur, sans limite (mais
 * avec une raison journalisée) pour un admin (`force`).
 */
export async function setPrimary(
  db: Db,
  settings: Settings,
  discordId: string,
  userId: number,
  now: Date,
  opts: { force?: boolean } = {},
) {
  const season = await currentSeason(db, now);
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(discordAccounts)
      .where(eq(discordAccounts.discordId, discordId))
      .for('update');
    if (!account) throw new ApiError(404, 'link_not_found');
    const members = await tx
      .select()
      .from(discordLinks)
      .where(eq(discordLinks.discordId, discordId));
    const target = members.find((m) => m.userId === userId);
    if (!target) throw new ApiError(404, 'link_not_found');
    if (target.isPrimary) return { changed: false, previous: userId };
    const previous = members.find((m) => m.isPrimary)?.userId ?? null;
    if (!opts.force && (await primaryLeft(tx, settings, account, now)) <= 0) {
      throw new ApiError(409, 'primary_once_per_season');
    }
    await tx
      .update(discordLinks)
      .set({ isPrimary: false })
      .where(eq(discordLinks.discordId, discordId));
    await tx.update(discordLinks).set({ isPrimary: true }).where(eq(discordLinks.userId, userId));
    await enqueueBotEvent(tx, 'primary_changed', { discordId, userId, previous }, now);
    if (season && !opts.force) {
      const same = account.primaryChangedSeasonId === season.id;
      await tx
        .update(discordAccounts)
        .set({
          primaryChangedSeasonId: season.id,
          primaryChanges: same ? account.primaryChanges + 1 : 1,
          updatedAt: now,
        })
        .where(eq(discordAccounts.discordId, discordId));
    }
    return { changed: true, previous };
  });
}

/**
 * Compte à connecter avec un Twitch (connexion « avec Twitch ») : s'il sert à plusieurs comptes
 * du même groupe, le principal, sinon le plus ancien lié.
 */
export async function userForTwitch(db: Exec, twitchId: string): Promise<number | null> {
  const { rows } = await db.execute<{ user_id: number }>(sql`
    select t.user_id from twitch_links t
    left join discord_links l on l.user_id = t.user_id
    join users u on u.id = t.user_id
    where t.twitch_id = ${twitchId} and u.banned_at is null
    order by coalesce(l.is_primary, false) desc, t.linked_at, t.user_id limit 1
  `);
  return rows[0]?.user_id ?? null;
}

/** Compte à connecter avec un Discord : le principal du groupe, sinon le plus ancien lié. */
export async function userForDiscord(db: Exec, discordId: string): Promise<number | null> {
  const { rows } = await db.execute<{ user_id: number }>(sql`
    select l.user_id from discord_links l join users u on u.id = l.user_id
    where l.discord_id = ${discordId} and u.banned_at is null
    order by l.is_primary desc, l.linked_at, l.user_id limit 1
  `);
  return rows[0]?.user_id ?? null;
}

/** Comptes non bannis parmi `ids`. */
export async function notBanned(db: Exec, ids: number[]) {
  if (!ids.length) return [];
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, ids), sql`${users.bannedAt} is null`));
  return rows.map((r) => r.id);
}

/**
 * Sanction grave (triche, mule) : bannit le compte et **tout son groupe** de comptes liés,
 * coupe leurs sessions et les retire des classements. Journalisée dans `moderation_log`.
 * Renvoie les comptes bannis.
 */
export async function sanctionGroup(
  db: Db,
  adminId: number,
  userId: number,
  reason: string,
  now: Date,
) {
  const ids = await groupIds(db, userId);
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ bannedAt: now, banReason: reason, sanctionedAt: now })
      .where(and(inArray(users.id, ids), sql`${users.bannedAt} is null`));
    await tx.execute(sql`delete from sessions where user_id = any(${sql.param(ids)}::int[])`);
    const link = await discordOf(tx, userId);
    await enqueueBotEvent(
      tx,
      'sanction_applied',
      { userIds: ids, discordId: link?.discordId ?? null, reason, lifted: false },
      now,
    );
    await tx.execute(sql`
      insert into moderation_log (admin_id, action, details, created_at)
      values (${adminId}, 'group_ban', ${JSON.stringify({ userId, ids, reason })}::jsonb, ${now})
    `);
  });
  return ids;
}

/** Levée de la sanction pour tout le groupe (le retrait du classement de la saison reste). */
export async function liftGroupSanction(
  db: Db,
  adminId: number,
  userId: number,
  reason: string,
  now: Date,
) {
  const ids = await groupIds(db, userId);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ bannedAt: null, banReason: null }).where(inArray(users.id, ids));
    await tx.execute(sql`
      insert into moderation_log (admin_id, action, details, created_at)
      values (${adminId}, 'group_unban', ${JSON.stringify({ userId, ids, reason })}::jsonb, ${now})
    `);
  });
  return ids;
}

import { and, eq, inArray, sql } from 'drizzle-orm';
import { pixLooks } from './pix';
import {
  clanChests,
  clanContributions,
  clanCooldowns,
  clanMembers,
  clanObjectives,
  clanRequests,
  clans,
  currencyLedger,
  userCosmetics,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  CLAN_MOTTOS,
  CLAN_OBJECTIVES,
  addParisDays,
  clanChestTier,
  clanCountingMember,
  clanProgress,
  nextLeader,
  parisDayKey,
  parisWeekKey,
  pickClanObjectives,
  startOfParisWeek,
  type ClanEvent,
  type ClanRole,
  type ClansConfig,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { recordActivity } from './activity';
import { findUser, notify } from './community';
import { groupIds } from './linked-accounts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

const config = async (settings: Settings) => (await settings.economy(null)).clans;

/* ---------- Lecture ---------- */

async function membership(db: Exec, userId: number) {
  const [m] = await db.select().from(clanMembers).where(eq(clanMembers.userId, userId));
  return m ?? null;
}

/**
 * Comptes liés (§25.3.1) : si plusieurs comptes d'un même groupe sont dans le clan, seul celui
 * entré le premier compte pour le coffre et les objectifs collectifs.
 */
async function countsForClan(db: Exec, clanId: number, userId: number) {
  const group = await groupIds(db, userId);
  if (group.length < 2) return true;
  const rows = await db
    .select({ userId: clanMembers.userId, joinedAt: clanMembers.joinedAt })
    .from(clanMembers)
    .where(and(eq(clanMembers.clanId, clanId), inArray(clanMembers.userId, group)));
  return clanCountingMember(rows) === userId;
}

async function clanByTag(db: Exec, tag: string) {
  const [c] = await db
    .select()
    .from(clans)
    .where(sql`upper(${clans.tag}) = upper(${tag})`);
  if (!c) throw new ApiError(404, 'clan_not_found');
  return c;
}

async function memberCount(db: Exec, clanId: number) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(clanMembers)
    .where(eq(clanMembers.clanId, clanId));
  return r?.n ?? 0;
}

/** Membres, avec leurs points de la semaine et leur avatar. */
async function members(db: Exec, clanId: number, week: string) {
  const { rows } = await db.execute<{
    user_id: number;
    username: string;
    role: ClanRole;
    joined_at: Date;
    points: number;
    avatar: string | null;
    avatar_color: string | null;
    avatar_image: string | null;
    last_active_at: Date | null;
  }>(sql`
    select m.user_id, u.username, m.role, m.joined_at, coalesce(c.points, 0)::int as points,
           p.avatar, p.avatar_color, p.avatar_image, u.last_active_at
    from clan_members m join users u on u.id = m.user_id
    left join clan_contributions c on c.clan_id = m.clan_id and c.user_id = m.user_id and c.week = ${week}
    left join user_profiles p on p.user_id = m.user_id
    where m.clan_id = ${clanId}
    order by array_position(array['leader','officer','member'], m.role), points desc, m.joined_at
  `);
  return rows.map((r) => ({
    userId: r.user_id,
    username: r.username,
    role: r.role,
    joinedAt: new Date(r.joined_at),
    points: r.points,
    avatar: r.avatar ?? 'logo',
    avatarColor: r.avatar_color ?? '#4FE3D1',
    avatarImage: r.avatar_image ?? null,
    lastActiveAt: r.last_active_at ? new Date(r.last_active_at) : null,
  }));
}

/** Objectifs de la semaine, créés à la première lecture (cible selon la taille du clan). */
async function ensureObjectives(db: Exec, cfg: ClansConfig, clanId: number, week: string) {
  const existing = await db
    .select()
    .from(clanObjectives)
    .where(and(eq(clanObjectives.clanId, clanId), eq(clanObjectives.week, week)))
    .orderBy(clanObjectives.idx);
  if (existing.length) return existing;
  const picked = pickClanObjectives(cfg, clanId, week, await memberCount(db, clanId));
  await db
    .insert(clanObjectives)
    .values(picked.map((o, idx) => ({ clanId, week, idx, type: o.type, target: o.target })))
    .onConflictDoNothing();
  return db
    .select()
    .from(clanObjectives)
    .where(and(eq(clanObjectives.clanId, clanId), eq(clanObjectives.week, week)))
    .orderBy(clanObjectives.idx);
}

const objectiveView = (o: typeof clanObjectives.$inferSelect) => ({
  type: o.type,
  label: CLAN_OBJECTIVES[o.type as keyof typeof CLAN_OBJECTIVES]?.label(o.target) ?? o.type,
  target: o.target,
  progress: o.progress,
  done: !!o.completedAt,
});

/**
 * Chef inactif depuis `leaderInactiveDays` (ou parti) : le rôle passe à l'officier le plus
 * actif sur 30 jours, sinon au membre le plus actif. Vérifié à la lecture du clan.
 */
async function checkLeader(db: Exec, cfg: ClansConfig, clanId: number, now: Date) {
  const list = await members(db, clanId, parisWeekKey(now));
  const leader = list.find((m) => m.role === 'leader');
  const limit = now.getTime() - cfg.leaderInactiveDays * 86_400_000;
  const inactive = !leader || (leader.lastActiveAt ?? leader.joinedAt).getTime() < limit;
  if (!inactive) return false;
  // Activité sur 30 jours : points des 5 dernières semaines.
  const since = parisDayKey(addParisDays(startOfParisWeek(now), -28));
  const { rows } = await db.execute<{ user_id: number; points: number }>(sql`
    select user_id, sum(points)::int as points from clan_contributions
    where clan_id = ${clanId} and week >= ${since} group by user_id
  `);
  const points = new Map(rows.map((r) => [r.user_id, r.points]));
  const active = list.filter(
    (m) => m.role !== 'leader' && (m.lastActiveAt ?? m.joinedAt).getTime() >= limit,
  );
  const next = nextLeader(active.map((m) => ({ ...m, points: points.get(m.userId) ?? 0 })));
  if (!next) return false;
  if (leader) {
    await db
      .update(clanMembers)
      .set({ role: 'member' })
      .where(eq(clanMembers.userId, leader.userId));
  }
  await db.update(clanMembers).set({ role: 'leader' }).where(eq(clanMembers.userId, next.userId));
  return true;
}

/** Semaine précédente : coffre ouvrable par chaque membre éligible. */
async function chestStatus(db: Exec, cfg: ClansConfig, clanId: number, userId: number, now: Date) {
  const lastWeek = parisWeekKey(addParisDays(startOfParisWeek(now), -7));
  const objectives = await db
    .select()
    .from(clanObjectives)
    .where(and(eq(clanObjectives.clanId, clanId), eq(clanObjectives.week, lastWeek)));
  const done = objectives.filter((o) => o.completedAt).length;
  const tier = clanChestTier(cfg, done);
  const [opened] = await db
    .select()
    .from(clanChests)
    .where(and(eq(clanChests.week, lastWeek), eq(clanChests.userId, userId)));
  const m = await membership(db, userId);
  const [contrib] = await db
    .select({ points: clanContributions.points })
    .from(clanContributions)
    .where(
      and(
        eq(clanContributions.clanId, clanId),
        eq(clanContributions.week, lastWeek),
        eq(clanContributions.userId, userId),
      ),
    );
  // Membre arrivé moins de `chestMinMemberDays` avant la fin de la semaine : pas de coffre.
  const weekEnd = startOfParisWeek(now).getTime();
  const tooNew = !m || weekEnd - m.joinedAt.getTime() < cfg.chestMinMemberDays * 86_400_000;
  const reason = !tier
    ? 'no_objective'
    : opened
      ? 'opened'
      : tooNew
        ? 'too_new'
        : !contrib?.points
          ? 'inactive'
          : null;
  return {
    week: lastWeek,
    objectivesDone: done,
    tier,
    opened: opened ? (opened.contents as Record<string, unknown>) : null,
    canOpen: reason === null,
    reason,
  };
}

function clanView(c: typeof clans.$inferSelect, count: number) {
  return {
    name: c.name,
    tag: c.tag,
    emblem: c.emblem,
    emblemColor: c.emblemColor,
    motto: c.motto,
    mottoText: CLAN_MOTTOS[c.motto as keyof typeof CLAN_MOTTOS] ?? '',
    recruit: c.recruit,
    members: count,
    createdAt: c.createdAt,
  };
}

/** Écran « Mon clan » : clan, membres, objectifs, coffre, demandes ; ou invitations reçues. */
export async function myClan(db: Db, settings: Settings, userId: number, now: Date) {
  const cfg = await config(settings);
  const m = await membership(db, userId);
  if (!m) {
    const { rows } = await db.execute<{
      tag: string;
      name: string;
      emblem: string;
      emblem_color: string;
      by: string | null;
    }>(sql`
      select c.tag, c.name, c.emblem, c.emblem_color, u.username as by from clan_requests r
      join clans c on c.id = r.clan_id left join users u on u.id = r.invited_by
      where r.user_id = ${userId} and r.kind = 'invite' order by r.created_at desc
    `);
    const { rows: pending } = await db.execute<{ tag: string }>(sql`
      select c.tag from clan_requests r join clans c on c.id = r.clan_id
      where r.user_id = ${userId} and r.kind = 'request'
    `);
    const [cd] = await db.select().from(clanCooldowns).where(eq(clanCooldowns.userId, userId));
    const [u] = await db
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId));
    const canCreateAt = new Date(u!.createdAt.getTime() + cfg.accountAgeDays * 86_400_000);
    return {
      clan: null,
      invites: rows.map((r) => ({
        tag: r.tag,
        name: r.name,
        emblem: r.emblem,
        emblemColor: r.emblem_color,
        by: r.by,
      })),
      requested: pending.map((r) => r.tag),
      cooldownUntil: cd && cd.until > now ? cd.until : null,
      canCreateAt: canCreateAt > now ? canCreateAt : null,
    };
  }
  await checkLeader(db, cfg, m.clanId, now);
  const me = (await membership(db, userId))!;
  const [c] = await db.select().from(clans).where(eq(clans.id, me.clanId));
  const week = parisWeekKey(now);
  const list = await members(db, me.clanId, week);
  // Pix de chaque membre (« Mon Pix », 25/10).
  const looks = await pixLooks(
    db,
    list.map((m) => m.userId),
  );
  const objectives = await ensureObjectives(db, cfg, me.clanId, week);
  const staff = me.role !== 'member';
  const { rows: requests } = staff
    ? await db.execute<{ username: string; kind: string }>(sql`
        select u.username, r.kind from clan_requests r join users u on u.id = r.user_id
        where r.clan_id = ${me.clanId} order by r.created_at
      `)
    : { rows: [] };
  return {
    clan: clanView(c!, list.length),
    role: me.role,
    maxMembers: cfg.maxMembers,
    officersMax: cfg.officersMax,
    members: list.map(({ lastActiveAt: _l, userId, ...rest }) => ({
      ...rest,
      pix: looks.get(userId) ?? null,
    })),
    objectives: objectives.map(objectiveView),
    chest: await chestStatus(db, cfg, me.clanId, userId, now),
    requests: requests.filter((r) => r.kind === 'request').map((r) => r.username),
    invited: requests.filter((r) => r.kind === 'invite').map((r) => r.username),
  };
}

/** Fiche publique d'un clan (membres, objectifs remplis, codex). */
export async function publicClan(
  db: Db,
  settings: Settings,
  viewer: number,
  tag: string,
  now: Date,
) {
  const cfg = await config(settings);
  const c = await clanByTag(db, tag);
  const list = await members(db, c.id, parisWeekKey(now));
  const m = await membership(db, viewer);
  const [req] = await db
    .select({ kind: clanRequests.kind })
    .from(clanRequests)
    .where(and(eq(clanRequests.clanId, c.id), eq(clanRequests.userId, viewer)));
  return {
    clan: clanView(c, list.length),
    maxMembers: cfg.maxMembers,
    members: list.map((x) => ({
      username: x.username,
      role: x.role,
      avatar: x.avatar,
      avatarColor: x.avatarColor,
      avatarImage: x.avatarImage,
    })),
    codex: await clanCodex(db, c.id),
    mine: m?.clanId === c.id,
    request: req?.kind ?? null,
  };
}

/** Codex de clan : cartes classiques possédées par au moins un membre (rien n'est partagé). */
export async function clanCodex(db: Exec, clanId: number) {
  const { rows } = await db.execute<{ rarity: string; n: number }>(sql`
    select c.rarity, count(*)::int as n from cards c
    where c.id in (
      select distinct uc.card_id from user_cards uc join clan_members m on m.user_id = uc.user_id
      where m.clan_id = ${clanId} and uc.season_id is null)
    group by c.rarity
  `);
  const byRarity = Object.fromEntries(rows.map((r) => [r.rarity, r.n]));
  const { rows: sets } = await db.execute<{
    name: string;
    type: string;
    key: string;
    owned: number;
    total: number;
  }>(sql`
    with owned as (
      select distinct uc.card_id from user_cards uc join clan_members m on m.user_id = uc.user_id
      where m.clan_id = ${clanId} and uc.season_id is null
    ), oc as (
      select sc.set_id, count(*)::int as n from owned join set_cards sc on sc.card_id = owned.card_id
      group by sc.set_id
    )
    select s.name, s.type, s.key, oc.n as owned, s.total from oc join sets s on s.id = oc.set_id
    where s.series_id = (select max(id) from series)
    order by (oc.n::float / s.total) desc, s.total desc limit 8
  `);
  const { rows: done } = await db.execute<{ n: number }>(sql`
    with owned as (
      select distinct uc.card_id from user_cards uc join clan_members m on m.user_id = uc.user_id
      where m.clan_id = ${clanId} and uc.season_id is null
    ), oc as (
      select sc.set_id, count(*)::int as n from owned join set_cards sc on sc.card_id = owned.card_id
      group by sc.set_id
    )
    select count(*)::int as n from oc join sets s on s.id = oc.set_id
    where s.series_id = (select max(id) from series) and oc.n = s.total
  `);
  return {
    cards: rows.reduce((a, r) => a + r.n, 0),
    byRarity,
    setsDone: done[0]?.n ?? 0,
    closestSets: sets,
  };
}

export async function listClans(db: Db, settings: Settings, search: string) {
  const cfg = await config(settings);
  const q = search.trim();
  const { rows } = await db.execute<{
    id: number;
    name: string;
    tag: string;
    emblem: string;
    emblem_color: string;
    motto: string;
    recruit: string;
    members: number;
  }>(sql`
    select c.id, c.name, c.tag, c.emblem, c.emblem_color, c.motto, c.recruit,
           (select count(*)::int from clan_members m where m.clan_id = c.id) as members
    from clans c
    ${q ? sql`where px_unaccent(lower(c.name)) like '%' || px_unaccent(lower(${q})) || '%' or upper(c.tag) = upper(${q})` : sql``}
    order by members desc, c.created_at limit 30
  `);
  return {
    maxMembers: cfg.maxMembers,
    clans: rows.map((r) => ({
      name: r.name,
      tag: r.tag,
      emblem: r.emblem,
      emblemColor: r.emblem_color,
      mottoText: CLAN_MOTTOS[r.motto as keyof typeof CLAN_MOTTOS] ?? '',
      recruit: r.recruit,
      members: r.members,
    })),
  };
}

/* ---------- Entrée, sortie, rôles ---------- */

async function assertFree(db: Exec, userId: number, now: Date) {
  if (await membership(db, userId)) throw new ApiError(409, 'already_in_clan');
  const [cd] = await db.select().from(clanCooldowns).where(eq(clanCooldowns.userId, userId));
  if (cd && cd.until > now) throw new ApiError(409, 'clan_cooldown', { until: cd.until });
}

async function addMember(
  tx: Tx,
  cfg: ClansConfig,
  clanId: number,
  userId: number,
  role: ClanRole,
  now: Date,
) {
  // Verrou du clan : deux entrées simultanées ne dépassent pas la taille maximale.
  await tx.execute(sql`select id from clans where id = ${clanId} for update`);
  if ((await memberCount(tx, clanId)) >= cfg.maxMembers) throw new ApiError(409, 'clan_full');
  await tx.insert(clanMembers).values({ userId, clanId, role, joinedAt: now });
  await tx.delete(clanRequests).where(eq(clanRequests.userId, userId));
  const [c] = await tx.select().from(clans).where(eq(clans.id, clanId));
  await recordActivity(tx, userId, 'clan_join', { clan: c!.name, tag: c!.tag }, now);
  return c!;
}

export async function createClan(
  db: Db,
  settings: Settings,
  userId: number,
  input: {
    name: string;
    tag: string;
    emblem: string;
    emblemColor: string;
    motto: string;
    recruit: string;
  },
  now: Date,
) {
  const cfg = await config(settings);
  const [u] = await db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  if (now.getTime() - u!.createdAt.getTime() < cfg.accountAgeDays * 86_400_000) {
    throw new ApiError(409, 'clan_account_too_new');
  }
  await assertFree(db, userId, now);
  const taken = await db
    .select({ id: clans.id })
    .from(clans)
    .where(
      sql`lower(${clans.name}) = lower(${input.name}) or upper(${clans.tag}) = upper(${input.tag})`,
    );
  if (taken.length) throw new ApiError(409, 'clan_taken');
  return db.transaction(async (tx) => {
    const [c] = await tx
      .insert(clans)
      .values({ ...input, createdBy: userId, createdAt: now })
      .returning();
    await addMember(tx, cfg, c!.id, userId, 'leader', now);
    return { tag: c!.tag };
  });
}

async function notifyStaff(
  db: Exec,
  clanId: number,
  kind: 'clan_join' | 'clan_request',
  payload: Record<string, unknown>,
  now: Date,
) {
  const staff = await db
    .select({ userId: clanMembers.userId })
    .from(clanMembers)
    .where(and(eq(clanMembers.clanId, clanId), inArray(clanMembers.role, ['leader', 'officer'])));
  for (const s of staff) await notify(db, s.userId, kind, payload, now);
}

/** Entrée libre, demande (clan « sur demande ») ou acceptation d'une invitation reçue. */
export async function joinClan(db: Db, settings: Settings, userId: number, tag: string, now: Date) {
  const cfg = await config(settings);
  const c = await clanByTag(db, tag);
  await assertFree(db, userId, now);
  const [invite] = await db
    .select()
    .from(clanRequests)
    .where(
      and(
        eq(clanRequests.clanId, c.id),
        eq(clanRequests.userId, userId),
        eq(clanRequests.kind, 'invite'),
      ),
    );
  const [me] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId));
  if (invite || c.recruit === 'open') {
    await db.transaction(async (tx) => {
      await addMember(tx, cfg, c.id, userId, 'member', now);
      await notifyStaff(tx, c.id, 'clan_join', { from: me!.username, clan: c.name }, now);
    });
    return { status: 'joined' as const };
  }
  if (c.recruit === 'invite') throw new ApiError(403, 'clan_invite_only');
  await db
    .insert(clanRequests)
    .values({ clanId: c.id, userId, kind: 'request', createdAt: now })
    .onConflictDoNothing();
  await notifyStaff(db, c.id, 'clan_request', { from: me!.username, clan: c.name }, now);
  return { status: 'requested' as const };
}

/** Annule sa demande, ou refuse une invitation. */
export async function cancelRequest(db: Db, userId: number, tag: string) {
  const c = await clanByTag(db, tag);
  await db
    .delete(clanRequests)
    .where(and(eq(clanRequests.clanId, c.id), eq(clanRequests.userId, userId)));
}

async function staffOf(db: Exec, userId: number) {
  const m = await membership(db, userId);
  if (!m) throw new ApiError(404, 'no_clan');
  if (m.role === 'member') throw new ApiError(403, 'clan_forbidden');
  return m;
}

export async function inviteToClan(
  db: Db,
  settings: Settings,
  userId: number,
  username: string,
  now: Date,
) {
  const cfg = await config(settings);
  const m = await staffOf(db, userId);
  const target = await findUser(db, username);
  if (!target) throw new ApiError(404, 'player_not_found');
  if (await membership(db, target.id)) throw new ApiError(409, 'player_in_clan');
  if ((await memberCount(db, m.clanId)) >= cfg.maxMembers) throw new ApiError(409, 'clan_full');
  const [c] = await db.select().from(clans).where(eq(clans.id, m.clanId));
  const [me] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId));
  await db
    .insert(clanRequests)
    .values({
      clanId: m.clanId,
      userId: target.id,
      kind: 'invite',
      invitedBy: userId,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [clanRequests.clanId, clanRequests.userId],
      set: { kind: 'invite', invitedBy: userId, createdAt: now },
    });
  await notify(
    db,
    target.id,
    'clan_invite',
    { from: me!.username, clan: c!.name, tag: c!.tag },
    now,
  );
}

/** Chef ou officier : accepte ou refuse une demande d'entrée. */
export async function decideRequest(
  db: Db,
  settings: Settings,
  userId: number,
  username: string,
  accept: boolean,
  now: Date,
) {
  const cfg = await config(settings);
  const m = await staffOf(db, userId);
  const target = await findUser(db, username);
  if (!target) throw new ApiError(404, 'player_not_found');
  const [req] = await db
    .select()
    .from(clanRequests)
    .where(and(eq(clanRequests.clanId, m.clanId), eq(clanRequests.userId, target.id)));
  if (!req) throw new ApiError(404, 'request_not_found');
  if (!accept) {
    await db
      .delete(clanRequests)
      .where(and(eq(clanRequests.clanId, m.clanId), eq(clanRequests.userId, target.id)));
    return;
  }
  if (req.kind !== 'request') throw new ApiError(409, 'request_not_found');
  await assertFree(db, target.id, now);
  await db.transaction(async (tx) => {
    const c = await addMember(tx, cfg, m.clanId, target.id, 'member', now);
    await notify(tx, target.id, 'clan_join', { clan: c.name, tag: c.tag, accepted: true }, now);
  });
}

async function setCooldown(db: Exec, cfg: ClansConfig, userId: number, now: Date) {
  const until = new Date(now.getTime() + cfg.switchCooldownHours * 3_600_000);
  await db
    .insert(clanCooldowns)
    .values({ userId, until })
    .onConflictDoUpdate({ target: clanCooldowns.userId, set: { until } });
}

/** Quitter : le chef passe la main (ou le clan disparaît s'il était seul) ; délai `clans.switchCooldownHours`. */
export async function leaveClan(db: Db, settings: Settings, userId: number, now: Date) {
  const cfg = await config(settings);
  const m = await membership(db, userId);
  if (!m) throw new ApiError(404, 'no_clan');
  await db.transaction(async (tx) => {
    if (m.role === 'leader') {
      const list = await members(tx, m.clanId, parisWeekKey(now));
      const next = nextLeader(list);
      if (next) {
        await tx
          .update(clanMembers)
          .set({ role: 'leader' })
          .where(eq(clanMembers.userId, next.userId));
      } else {
        await tx.delete(clans).where(eq(clans.id, m.clanId));
      }
    }
    await tx.delete(clanMembers).where(eq(clanMembers.userId, userId));
    await setCooldown(tx, cfg, userId, now);
  });
}

/** Exclusion : le chef exclut tout le monde, un officier seulement les membres. */
export async function kickMember(
  db: Db,
  settings: Settings,
  userId: number,
  username: string,
  now: Date,
) {
  const cfg = await config(settings);
  const m = await staffOf(db, userId);
  const target = await findUser(db, username);
  const t = target ? await membership(db, target.id) : null;
  if (!target || !t || t.clanId !== m.clanId) throw new ApiError(404, 'player_not_found');
  if (
    target.id === userId ||
    t.role === 'leader' ||
    (m.role === 'officer' && t.role !== 'member')
  ) {
    throw new ApiError(403, 'clan_forbidden');
  }
  await db.transaction(async (tx) => {
    await tx.delete(clanMembers).where(eq(clanMembers.userId, target.id));
    // Même délai qu'un départ : pas d'allers-retours arrangés pour cumuler les coffres.
    await setCooldown(tx, cfg, target.id, now);
  });
}

/** Chef : nomme officier (3 au plus), remet membre, ou passe la main. */
export async function setRole(
  db: Db,
  settings: Settings,
  userId: number,
  username: string,
  role: ClanRole,
) {
  const cfg = await config(settings);
  const m = await membership(db, userId);
  if (!m || m.role !== 'leader') throw new ApiError(403, 'clan_forbidden');
  const target = await findUser(db, username);
  const t = target ? await membership(db, target.id) : null;
  if (!target || !t || t.clanId !== m.clanId || target.id === userId) {
    throw new ApiError(404, 'player_not_found');
  }
  await db.transaction(async (tx) => {
    if (role === 'officer' && t.role !== 'officer') {
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(clanMembers)
        .where(and(eq(clanMembers.clanId, m.clanId), eq(clanMembers.role, 'officer')));
      if ((r?.n ?? 0) >= cfg.officersMax) throw new ApiError(409, 'clan_officers_full');
    }
    if (role === 'leader') {
      await tx.update(clanMembers).set({ role: 'officer' }).where(eq(clanMembers.userId, userId));
    }
    await tx.update(clanMembers).set({ role }).where(eq(clanMembers.userId, target.id));
  });
}

/** Chef : emblème, couleur, devise et mode de recrutement (le nom et le tag ne changent pas). */
export async function updateClan(
  db: Db,
  userId: number,
  input: { emblem: string; emblemColor: string; motto: string; recruit: string },
) {
  const m = await membership(db, userId);
  if (!m || m.role !== 'leader') throw new ApiError(403, 'clan_forbidden');
  await db.update(clans).set(input).where(eq(clans.id, m.clanId));
}

/* ---------- Objectifs et coffre ---------- */

/**
 * Progression des objectifs de la semaine et participation du membre, dans la transaction de
 * l'action (révélation, ouverture, recyclage, victoire en duel).
 */
export async function trackClan(
  tx: Exec,
  cfg: ClansConfig | null,
  userId: number,
  events: readonly ClanEvent[],
  now: Date,
) {
  if (!cfg || !events.length) return;
  const m = await membership(tx, userId);
  if (!m) return;
  if (!(await countsForClan(tx, m.clanId, userId))) return;
  const week = parisWeekKey(now);
  const objectives = await ensureObjectives(tx, cfg, m.clanId, week);
  let points = 0;
  for (const o of objectives) {
    const inc = clanProgress(o.type as keyof typeof CLAN_OBJECTIVES, events);
    if (inc <= 0) continue;
    points += inc;
    if (o.completedAt) continue;
    // Mise à jour atomique : deux membres qui avancent en même temps ne se marchent pas dessus.
    await tx.execute(sql`
      update clan_objectives set progress = least(target, progress + ${inc}),
        completed_at = case when progress + ${inc} >= target then ${now}::timestamptz else null end
      where clan_id = ${m.clanId} and week = ${week} and idx = ${o.idx} and completed_at is null
    `);
  }
  // Toute action compte pour la participation (membre actif), même hors objectifs.
  const participation = Math.max(points, 1);
  await tx
    .insert(clanContributions)
    .values({ clanId: m.clanId, week, userId, points: participation })
    .onConflictDoUpdate({
      target: [clanContributions.clanId, clanContributions.week, clanContributions.userId],
      set: { points: sql`${clanContributions.points} + ${participation}` },
    });
}

/**
 * Coffre de la semaine passée : éclats, packs de clan (cartes liées) et parfois un cosmétique.
 * Un par joueur et par semaine, même en changeant de clan.
 */
export async function openChest(
  db: Db,
  settings: Settings,
  userId: number,
  now: Date,
  roll: (max: number) => number,
) {
  const cfg = await config(settings);
  const m = await membership(db, userId);
  if (!m) throw new ApiError(404, 'no_clan');
  if (!(await countsForClan(db, m.clanId, userId))) throw new ApiError(409, 'linked_clan');
  const status = await chestStatus(db, cfg, m.clanId, userId, now);
  if (!status.canOpen || !status.tier) throw new ApiError(409, `chest_${status.reason}`);
  const tier = status.tier;
  const [c] = await db.select().from(clans).where(eq(clans.id, m.clanId));
  const cosmetic =
    tier.cosmeticPercent > 0 && roll(10_000) < tier.cosmeticPercent * 100
      ? `clan:${c!.tag}:${status.week}:badge`
      : null;
  const contents = { shards: tier.shards, clanPacks: tier.clanPacks, cosmetic };
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(clanChests)
      .values({ clanId: m.clanId, week: status.week, userId, contents, openedAt: now })
      .onConflictDoNothing()
      .returning();
    if (!inserted.length) throw new ApiError(409, 'chest_opened');
    await tx
      .update(users)
      .set({
        shards: sql`${users.shards} + ${tier.shards}`,
        clanPacks: sql`${users.clanPacks} + ${tier.clanPacks}`,
      })
      .where(eq(users.id, userId));
    if (tier.shards) {
      await tx.insert(currencyLedger).values({
        userId,
        currency: 'shards',
        delta: tier.shards,
        reason: 'clan_chest',
        refId: m.clanId,
      });
    }
    if (cosmetic) {
      await tx
        .insert(userCosmetics)
        .values({ userId, cosmeticRef: cosmetic, kind: 'badge', obtainedAt: now })
        .onConflictDoNothing();
    }
    // Fil : « Le clan X a ouvert son coffre », une fois par clan et par semaine.
    const { rows } = await tx.execute(sql`
      select 1 from clan_chests where clan_id = ${m.clanId} and week = ${status.week} and user_id <> ${userId} limit 1
    `);
    if (!rows.length) {
      await recordActivity(
        tx,
        userId,
        'clan_chest',
        { clan: c!.name, tag: c!.tag, objectives: status.objectivesDone },
        now,
      );
    }
    return contents;
  });
}

/* ---------- Classement mensuel ---------- */

// Dans `@pixpedia/db` : le job `clan-month` du worker verse les cosmétiques du mois.
export { clanRanking, grantClanMonth } from '@pixpedia/db';

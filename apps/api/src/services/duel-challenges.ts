import { and, eq, or, sql } from 'drizzle-orm';
import { duelChallenges, duels, users, type Db, type Settings } from '@pixpedia/db';
import { rankOf } from '@pixpedia/shared';
import { nameMatches } from '../games';
import { ApiError } from '../errors';
import { isBlocked, notify } from './community';
import { createDuel, deckEntries, ratingOf, validateDeck } from './duel';

/**
 * Défis entre joueurs (duel amical, demande du 16/10) : on cherche un joueur par son pseudo,
 * on le défie avec son deck, il accepte avec le sien. Pas de classement ni de récompense : rien
 * à gagner à s'arranger entre amis. Un défi expire au bout de `CHALLENGE_MINUTES`.
 */
export const CHALLENGE_MINUTES = 5;

/** Défis en attente arrivés à expiration : marqués expirés (lecture paresseuse). */
async function expire(db: Db, now: Date) {
  await db
    .update(duelChallenges)
    .set({ status: 'expired' })
    .where(and(eq(duelChallenges.status, 'pending'), sql`${duelChallenges.expiresAt} <= ${now}`));
}

/** A-t-il un duel en cours ? */
async function busyIn(db: Db, userId: number): Promise<number | null> {
  const [d] = await db
    .select({ id: duels.id })
    .from(duels)
    .where(and(eq(duels.status, 'active'), or(eq(duels.p0, userId), eq(duels.p1, userId))))
    .limit(1);
  return d?.id ?? null;
}

/** Recherche de joueurs par pseudo (sans accents ni casse), avec leur rang de la saison. */
export async function searchPlayers(
  db: Db,
  settings: Settings,
  userId: number,
  query: string,
  now: Date,
) {
  const q = query.trim();
  if (q.length < 2) return [];
  const rows = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(
      and(
        nameMatches(users.username, q),
        sql`${users.id} <> ${userId}`,
        sql`not exists (select 1 from user_blocks b where (b.blocker = ${userId} and b.blocked = ${users.id}) or (b.blocker = ${users.id} and b.blocked = ${userId}))`,
      ),
    )
    .orderBy(users.username)
    .limit(10);
  const ranks = (await settings.economy(null))['duel.ranking'].ranks;
  return Promise.all(
    rows.map(async (r) => {
      const rating = await ratingOf(db, settings, r.id, now);
      return {
        username: r.username,
        rank: rankOf(rating.rating, ranks),
        inDuel: (await busyIn(db, r.id)) !== null,
      };
    }),
  );
}

/** Derniers adversaires humains (revanche rapide). */
export async function recentOpponents(db: Db, userId: number) {
  const { rows } = await db.execute<{ username: string; last: Date }>(sql`
    select u.username, max(d.created_at) as last from duels d
    join users u on u.id = case when d.p0 = ${userId} then d.p1 else d.p0 end
    where (d.p0 = ${userId} or d.p1 = ${userId}) and d.p1 is not null and d.mode in ('ranked', 'friendly')
    group by u.username order by last desc limit 5
  `);
  return rows.map((r) => r.username);
}

export async function createChallenge(
  db: Db,
  settings: Settings,
  userId: number,
  username: string,
  deckId: number,
  now: Date,
) {
  await expire(db, now);
  const [target] = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username})`);
  if (!target || (await isBlocked(db, userId, target.id))) {
    throw new ApiError(404, 'player_not_found');
  }
  if (target.id === userId) throw new ApiError(409, 'challenge_self');
  const eco = await settings.economy(null);
  const { entries } = await deckEntries(db, userId, deckId);
  const { issues } = await validateDeck(db, eco, userId, entries);
  if (issues.length) throw new ApiError(409, 'deck_invalid', { issues });
  const [pending] = await db
    .select({ id: duelChallenges.id })
    .from(duelChallenges)
    .where(
      and(
        eq(duelChallenges.status, 'pending'),
        or(
          and(eq(duelChallenges.fromUser, userId), eq(duelChallenges.toUser, target.id)),
          and(eq(duelChallenges.fromUser, target.id), eq(duelChallenges.toUser, userId)),
        ),
      ),
    );
  if (pending) throw new ApiError(409, 'challenge_pending', { challengeId: pending.id });
  const [c] = await db
    .insert(duelChallenges)
    .values({
      fromUser: userId,
      toUser: target.id,
      fromDeckId: deckId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + CHALLENGE_MINUTES * 60_000),
    })
    .returning();
  // Centre de notifications : le défi se voit depuis n'importe quel écran.
  const [me] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId));
  await notify(db, target.id, 'duel_challenge', { from: me!.username, challengeId: c!.id }, now);
  return { id: c!.id, to: target.username, expiresAt: c!.expiresAt };
}

/** Défis reçus et envoyés en attente, et les derniers acceptés (pour rejoindre le duel). */
export async function listChallenges(db: Db, userId: number, now: Date) {
  await expire(db, now);
  const { rows } = await db.execute<{
    id: number;
    from_user: number;
    from_name: string;
    to_name: string;
    status: string;
    duel_id: number | null;
    expires_at: Date;
  }>(sql`
    select c.id, c.from_user, f.username as from_name, t.username as to_name, c.status, c.duel_id, c.expires_at
    from duel_challenges c join users f on f.id = c.from_user join users t on t.id = c.to_user
    where (c.from_user = ${userId} or c.to_user = ${userId})
      and (c.status = 'pending' or (c.status = 'accepted' and c.created_at > ${new Date(now.getTime() - 15 * 60_000)}))
    order by c.created_at desc limit 20
  `);
  const view = (r: (typeof rows)[number]) => ({
    id: r.id,
    from: r.from_name,
    to: r.to_name,
    status: r.status,
    duelId: r.duel_id === null ? null : Number(r.duel_id),
    expiresAt: r.expires_at,
  });
  return {
    incoming: rows.filter((r) => r.from_user !== userId && r.status === 'pending').map(view),
    outgoing: rows.filter((r) => r.from_user === userId).map(view),
  };
}

async function findChallenge(db: Db, id: number) {
  const [c] = await db.select().from(duelChallenges).where(eq(duelChallenges.id, id));
  if (!c) throw new ApiError(404, 'challenge_not_found');
  return c;
}

/** Le joueur défié accepte avec son deck : le duel amical commence. */
export async function acceptChallenge(
  db: Db,
  settings: Settings,
  userId: number,
  id: number,
  deckId: number,
  now: Date,
) {
  await expire(db, now);
  const c = await findChallenge(db, id);
  if (c.toUser !== userId) throw new ApiError(404, 'challenge_not_found');
  if (c.status !== 'pending') throw new ApiError(409, `challenge_${c.status}`);
  if ((await busyIn(db, c.fromUser)) || (await busyIn(db, userId))) {
    throw new ApiError(409, 'player_in_duel');
  }
  const duel = await createDuel(
    db,
    settings,
    { mode: 'friendly', p0: c.fromUser, p1: userId, deckIds: [c.fromDeckId, deckId] },
    now,
  );
  // Une seule acceptation : le défi passe à « accepté » seulement s'il était encore en attente.
  const updated = await db
    .update(duelChallenges)
    .set({ status: 'accepted', duelId: duel.id })
    .where(and(eq(duelChallenges.id, id), eq(duelChallenges.status, 'pending')))
    .returning();
  if (!updated.length) {
    await db.delete(duels).where(eq(duels.id, duel.id));
    throw new ApiError(409, 'challenge_taken');
  }
  return { duelId: duel.id };
}

/** Refus (joueur défié) ou annulation (joueur qui a défié). */
export async function closeChallenge(db: Db, userId: number, id: number, now: Date) {
  await expire(db, now);
  const c = await findChallenge(db, id);
  if (c.toUser !== userId && c.fromUser !== userId) throw new ApiError(404, 'challenge_not_found');
  if (c.status !== 'pending') return;
  await db
    .update(duelChallenges)
    .set({ status: c.toUser === userId ? 'declined' : 'cancelled' })
    .where(eq(duelChallenges.id, id));
}

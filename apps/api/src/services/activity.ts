import { and, eq, sql } from 'drizzle-orm';
import { activity, activityReactions, enqueueBotEvent, type Db } from '@pixpedia/db';
import {
  FEED_SCOPES,
  GLOBAL_FEED_KINDS,
  type FeedScope,
  type ReactionKey,
  type Rarity,
} from '@pixpedia/shared';
import { loadCardViews } from '../cards';
import { ApiError } from '../errors';
import { notify } from './community';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;
const CURRENT_SERIES = sql`(select id from series order by id desc limit 1)`;

/**
 * Fil d'activité (lot 5, §25.5) : entrées générées par le jeu, jamais de texte saisi.
 * Écrites dans la transaction de l'action (révélation, fin de duel, clan).
 */
export async function recordActivity(
  tx: Exec,
  userId: number,
  kind: 'drop_hof' | 'drop_final' | 'set_complete' | 'duel_rank' | 'clan_join' | 'clan_chest',
  payload: Record<string, unknown>,
  now: Date,
  cardId: number | null = null,
) {
  await tx.insert(activity).values({ userId, kind, cardId, payload, createdAt: now });
}

/**
 * Après une révélation : tirage Boss final ou Hall of Fame (classique ou de saison), et sets
 * terminés par une carte nouvelle du classeur.
 */
export async function recordReveal(
  tx: Exec,
  userId: number,
  cards: { cardId: number; rarity: Rarity; finish: string; isNew: boolean; seasonId?: number }[],
  now: Date,
) {
  for (const c of cards) {
    if (c.rarity === 'hof' || c.rarity === 'final') {
      await recordActivity(
        tx,
        userId,
        c.rarity === 'hof' ? 'drop_hof' : 'drop_final',
        { finish: c.finish, ...(c.seasonId ? { seasonId: c.seasonId } : {}) },
        now,
        c.cardId,
      );
    }
    // Fil des drops du bot (#drops) : Boss final et Full art (le Hall of Fame a son propre événement).
    if (c.rarity !== 'hof' && (c.rarity === 'final' || c.finish === 'fullart')) {
      const { rows: copy } = await tx.execute<{ id: number }>(sql`
        select id from user_cards where user_id = ${userId} and card_id = ${c.cardId}
        order by (season_id is null) desc, id desc limit 1
      `);
      await enqueueBotEvent(
        tx,
        'card_drop',
        {
          userId,
          cardId: c.cardId,
          copyId: copy[0] ? Number(copy[0].id) : null,
          rarity: c.rarity,
          finish: c.finish,
        },
        now,
      );
    }
  }
  const fresh = cards.filter((c) => c.isNew && !c.seasonId).map((c) => c.cardId);
  if (!fresh.length) return;
  // Sets de la série en cours contenant ces cartes, désormais complets pour le joueur. Un set
  // plus grand que la collection ne peut pas être complet : écarté avant le comptage (05/12 :
  // 207 ms → 4 ms à chaque révélation pour 8 000 cartes, les sets vont jusqu'à 141 000 cartes).
  const { rows } = await tx.execute<{ id: number; name: string; type: string; key: string }>(sql`
    with mine as (
      select count(distinct card_id)::int as n from user_cards
      where user_id = ${userId} and season_id is null
    )
    select s.id, s.name, s.type, s.key from sets s
    where s.series_id = ${CURRENT_SERIES}
      and s.id in (select set_id from set_cards where card_id = any(${sql.param(fresh)}::int[]))
      and s.total <= (select n from mine)
      and s.total = (
        select count(distinct uc.card_id) from user_cards uc
        join set_cards sc on sc.card_id = uc.card_id and sc.set_id = s.id
        where uc.user_id = ${userId} and uc.season_id is null
      )
  `);
  for (const s of rows) {
    // Une seule entrée par set (un set refait après un recyclage ne repasse pas dans le fil).
    const { rows: seen } = await tx.execute(sql`
      select 1 from activity where user_id = ${userId} and kind = 'set_complete'
        and payload->>'setId' = ${String(s.id)} limit 1
    `);
    if (seen.length) continue;
    await recordActivity(
      tx,
      userId,
      'set_complete',
      { setId: String(s.id), name: s.name, type: s.type, key: s.key },
      now,
    );
    await enqueueBotEvent(
      tx,
      'set_completed',
      { userId, setId: s.id, name: s.name, type: s.type, key: s.key },
      now,
    );
  }
}

/** Entrées d'un fil vues par `viewer` (alias `a` sur `activity`). */
function scopeWhere(viewer: number, scope: FeedScope) {
  if (scope === 'friends') {
    return sql`(a.user_id = ${viewer} or a.user_id in (
      select case when f.user_low = ${viewer} then f.user_high else f.user_low end
      from friendships f where f.status = 'accepted' and (f.user_low = ${viewer} or f.user_high = ${viewer})))`;
  }
  if (scope === 'clan') {
    return sql`a.user_id in (
      select m.user_id from clan_members m
      where m.clan_id = (select clan_id from clan_members where user_id = ${viewer}))`;
  }
  return sql`(a.kind = any(${sql.param([...GLOBAL_FEED_KINDS])}::text[])
    and not coalesce((select p.hide_activity from user_profiles p where p.user_id = a.user_id), false))`;
}

/** Fil : amis (et soi), clan, ou global (Boss final et Hall of Fame des profils visibles). */
export async function feed(
  db: Db,
  viewer: number,
  scope: FeedScope,
  before: number | null,
  limit = 30,
) {
  const who = scopeWhere(viewer, scope);
  const { rows } = await db.execute<{
    id: number;
    kind: string;
    card_id: number | null;
    payload: Record<string, unknown>;
    created_at: Date;
    username: string;
    avatar: string | null;
    avatar_color: string | null;
    avatar_image: string | null;
    reactions: Record<string, number> | null;
    mine: string | null;
  }>(sql`
    select a.id, a.kind, a.card_id, a.payload, a.created_at, u.username, p.avatar, p.avatar_color, p.avatar_image,
      (select jsonb_object_agg(reaction, n) from (
         select reaction, count(*)::int as n from activity_reactions r where r.activity_id = a.id
         group by reaction) x) as reactions,
      (select reaction from activity_reactions r where r.activity_id = a.id and r.user_id = ${viewer}) as mine
    from activity a
    join users u on u.id = a.user_id
    left join user_profiles p on p.user_id = a.user_id
    where ${who}
      ${before ? sql`and a.id < ${before}` : sql``}
      and not exists (select 1 from user_blocks b where (b.blocker = ${viewer} and b.blocked = a.user_id)
                                                   or (b.blocker = a.user_id and b.blocked = ${viewer}))
    order by a.id desc limit ${limit}
  `);
  const views = await loadCardViews(db, [
    ...new Set(rows.flatMap((r) => (r.card_id ? [r.card_id] : []))),
  ]);
  // Une carte de saison s'affiche avec la rareté de son set : le fil montre la carte classique,
  // l'entrée garde la rareté réellement tirée (le libellé du fil vient de `kind`).
  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      username: r.username,
      avatar: r.avatar ?? 'logo',
      avatarColor: r.avatar_color ?? '#4FE3D1',
      avatarImage: r.avatar_image ?? null,
      payload: r.payload,
      card: r.card_id ? (views.get(r.card_id) ?? null) : null,
      createdAt: r.created_at,
      reactions: r.reactions ?? {},
      mine: r.mine,
    })),
    next: rows.length === limit ? Number(rows[rows.length - 1]!.id) : null,
  };
}

/** Réagit (ou retire sa réaction avec `null`) ; jamais sur sa propre entrée. */
export async function react(
  db: Db,
  viewer: number,
  activityId: number,
  reaction: ReactionKey | null,
  now: Date,
) {
  const [entry] = await db.select().from(activity).where(eq(activity.id, activityId));
  if (!entry) throw new ApiError(404, 'activity_not_found');
  // Seulement une entrée d'un des fils du joueur (pas d'id deviné, pas d'activité masquée).
  const { rows: visible } = await db.execute(sql`
    select 1 from activity a where a.id = ${activityId} and (${sql.join(
      FEED_SCOPES.map((scope) => scopeWhere(viewer, scope)),
      sql` or `,
    )}) limit 1
  `);
  if (!visible.length) throw new ApiError(404, 'activity_not_found');
  if (entry.userId === viewer) throw new ApiError(409, 'react_self');
  const { rows: blocked } = await db.execute(sql`
    select 1 from user_blocks where (blocker = ${viewer} and blocked = ${entry.userId})
      or (blocker = ${entry.userId} and blocked = ${viewer}) limit 1
  `);
  if (blocked.length) throw new ApiError(404, 'activity_not_found');
  if (reaction === null) {
    await db
      .delete(activityReactions)
      .where(
        and(eq(activityReactions.activityId, activityId), eq(activityReactions.userId, viewer)),
      );
    return;
  }
  const [existing] = await db
    .select({ r: activityReactions.reaction })
    .from(activityReactions)
    .where(and(eq(activityReactions.activityId, activityId), eq(activityReactions.userId, viewer)));
  if (!existing) {
    // Première réaction de ce joueur sur l'entrée : son auteur est prévenu.
    const { rows } = await db.execute<{ username: string; name: string | null }>(sql`
      select u.username, g.name from users u
      left join cards c on c.id = ${entry.cardId} left join games g on g.id = c.game_id
      where u.id = ${viewer}
    `);
    await notify(
      db,
      entry.userId,
      'reaction',
      {
        from: rows[0]!.username,
        reaction,
        card: rows[0]!.name ?? (entry.payload as { name?: string }).name ?? null,
      },
      now,
    );
  }
  await db
    .insert(activityReactions)
    .values({ activityId, userId: viewer, reaction, createdAt: now })
    .onConflictDoUpdate({
      target: [activityReactions.activityId, activityReactions.userId],
      set: { reaction, createdAt: now },
    });
}

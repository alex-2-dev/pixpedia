import { and, eq, or, sql } from 'drizzle-orm';
import { accountLevelOf } from './quests';
import { pixLooks } from './pix';
import {
  avatarUploads,
  friendships,
  notifications,
  profileShowcase,
  userBlocks,
  userProfiles,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  BASE_AVATARS,
  FRIENDS_MAX,
  earnedTitles,
  profileVisibility,
  rankOf,
  cosmeticName,
  parseShopCosmetic,
  type AvatarSource,
  type NotificationKind,
  type ProfilePrivacy,
  type ProfileRelation,
  type ProfileUpdate,
  FAVORITE_FRANCHISES,
  SHOWCASE_MAX,
  SHOWCASE_SIZE,
  showcaseSizeFor,
} from '@pixpedia/shared';
import { isSubscriber, showcaseSizeOf } from './subscription';
import { applyLooks, loadCardViews, loadSeasonVersions, withSeasonVersion } from '../cards';
import { featureFor } from './feature-access';
import { ApiError } from '../errors';
import { avatarPath, pendingUpload } from './avatars';
import { nameMatches } from '../games';
import { ratingOf } from './duel';
import { groupIds } from './linked-accounts';

/** Ordre des raretés, de la plus rare à la plus commune (comparaison, vitrine par défaut). */
const RARITY_ORDER = sql`array['hof','final','boss','combo','bonus','starter']`;

export async function findUser(db: Db, username: string) {
  const [u] = await db
    .select({ id: users.id, username: users.username, createdAt: users.createdAt })
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username})`);
  return u ?? null;
}

/** Un des deux a bloqué l'autre ? */
export async function isBlocked(db: Pick<Db, 'select'>, a: number, b: number) {
  const [row] = await db
    .select({ x: userBlocks.blocker })
    .from(userBlocks)
    .where(
      or(
        and(eq(userBlocks.blocker, a), eq(userBlocks.blocked, b)),
        and(eq(userBlocks.blocker, b), eq(userBlocks.blocked, a)),
      ),
    )
    .limit(1);
  return !!row;
}

export const pair = (a: number, b: number) => (a < b ? [a, b] : [b, a]) as [number, number];

export async function areFriends(db: Db, a: number, b: number) {
  const [low, high] = pair(a, b);
  const [row] = await db
    .select({ s: friendships.status })
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)));
  return row?.s === 'accepted';
}

/** État de l'amitié vu par `viewer` : ami, demande envoyée, demande reçue, rien. */
export async function friendStatus(db: Db, viewer: number, other: number) {
  const [low, high] = pair(viewer, other);
  const [row] = await db
    .select()
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)));
  if (!row) return 'none' as const;
  if (row.status === 'accepted') return 'friend' as const;
  return row.requestedBy === viewer ? ('outgoing' as const) : ('incoming' as const);
}

export async function relationOf(db: Db, viewer: number | null, owner: number) {
  if (viewer === owner) return 'self' as ProfileRelation;
  if (!viewer) return 'none' as ProfileRelation;
  if (await isBlocked(db, viewer, owner)) return 'blocked' as ProfileRelation;
  return ((await areFriends(db, viewer, owner)) ? 'friend' : 'none') as ProfileRelation;
}

export async function profileSettings(db: Db, userId: number) {
  const [p] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId));
  return {
    avatar: p?.avatar ?? 'logo',
    avatarColor: p?.avatarColor ?? '#4FE3D1',
    avatarSource: (p?.avatarSource ?? 'icon') as AvatarSource,
    avatarCopyId: p?.avatarCopyId ?? null,
    avatarUploadId: p?.avatarUploadId ?? null,
    avatarImage: p?.avatarImage ?? null,
    titleRef: p?.titleRef ?? null,
    /** Objets de profil achetés en Octets (12/12) : cadre, fond, dos de carte décoratif. */
    frameRef: p?.frameRef ?? null,
    backgroundRef: p?.backgroundRef ?? null,
    cardBackRef: p?.cardBackRef ?? null,
    privacy: (p?.privacy ?? 'public') as ProfilePrivacy,
    hideActivity: p?.hideActivity ?? false,
    discordMention: p?.discordMention ?? null,
  };
}

/**
 * Statistiques du joueur (profil, titres, succès). Collection classique seulement ; duels
 * gagnés hors tutoriel (statut `over`).
 */
export async function playerStats(db: Pick<Db, 'execute'>, userId: number) {
  const { rows } = await db.execute<{
    cards: number;
    hof: number;
    final: number;
    copies: number;
    sets_done: number;
    duel_wins: number;
    packs_opened: number;
    trades: number;
    friends: number;
    forged: number;
  }>(sql`
    with mine as (
      select distinct uc.card_id from user_cards uc where uc.user_id = ${userId} and uc.season_id is null
    ), oc as (
      select sc.set_id, count(distinct sc.card_id)::int as n
      from mine join set_cards sc on sc.card_id = mine.card_id group by sc.set_id
    )
    select
      (select count(*)::int from mine) as cards,
      (select count(*)::int from mine join cards c on c.id = mine.card_id where c.rarity = 'hof') as hof,
      (select count(*)::int from mine join cards c on c.id = mine.card_id where c.rarity = 'final') as final,
      (select coalesce(sum(quantity), 0)::int from user_cards where user_id = ${userId}) as copies,
      (select count(*)::int from oc join sets s on s.id = oc.set_id
         where oc.n = s.total and s.series_id = (select max(id) from series)) as sets_done,
      (select count(*)::int from duels d where d.status = 'over' and d.mode <> 'tutorial'
         and ((d.p0 = ${userId} and d.winner = 0) or (d.p1 = ${userId} and d.winner = 1))) as duel_wins,
      (select count(*)::int from pack_openings where user_id = ${userId}) as packs_opened,
      (select count(*)::int from trades where status = 'accepted'
         and (from_user = ${userId} or to_user = ${userId})) as trades,
      (select count(*)::int from friendships where status = 'accepted'
         and (user_low = ${userId} or user_high = ${userId})) as friends,
      (select count(*)::int from user_cards where user_id = ${userId} and forged) as forged
  `);
  const r = rows[0]!;
  return {
    cards: r.cards,
    hof: r.hof,
    final: r.final,
    copies: r.copies,
    setsDone: r.sets_done,
    duelWins: r.duel_wins,
    packsOpened: r.packs_opened,
    trades: r.trades,
    friends: r.friends,
    forged: r.forged,
  };
}

/** Titres et avatars que le joueur peut choisir (gagnés en jouant ou cosmétiques de saison). */
export async function profileOptions(db: Db, userId: number) {
  const s = await playerStats(db, userId);
  const { rows } = await db.execute<{ cosmetic_ref: string; kind: string }>(sql`
    select cosmetic_ref, kind from user_cosmetics
    where user_id = ${userId} and kind in ('title', 'avatar', 'badge', 'frame', 'background', 'cardBack')
    order by obtained_at
  `);
  // Objets de la boutique (`shop:<type>:…`) : choisis à part ; le reste garde son usage d'avant.
  const shop = (r: { cosmetic_ref: string }) => parseShopCosmetic(r.cosmetic_ref) !== null;
  const cosmetic = (kind: string, fromShop = false) =>
    rows
      .filter(
        (r) => r.kind === kind && (kind === 'avatar' || kind === 'title' || shop(r) === fromShop),
      )
      .map((r) => ({
        ref: r.cosmetic_ref,
        label: cosmeticName(r.cosmetic_ref, r.kind),
      }));
  return {
    stats: s,
    titles: [...earnedTitles({ ...s }), ...cosmetic('title')],
    avatars: [...BASE_AVATARS.map((a) => ({ ref: a, label: a })), ...cosmetic('avatar')],
    badges: [...cosmetic('badge'), ...cosmetic('frame')],
    frames: cosmetic('frame', true),
    backgrounds: cosmetic('background', true),
    cardBacks: cosmetic('cardBack', true),
  };
}

/** Exemplaires de la vitrine, habillés comme dans le classeur de leur propriétaire. */
async function showcase(db: Db, userId: number, size: number = SHOWCASE_MAX) {
  const { rows } = await db.execute<{
    slot: number;
    copy_id: number;
    card_id: number;
    finish: string;
    combat: boolean;
    vip: boolean;
    season_id: number | null;
  }>(sql`
    select ps.slot, uc.id as copy_id, uc.card_id, uc.finish, uc.combat, uc.vip, uc.season_id
    from profile_showcase ps join user_cards uc on uc.id = ps.copy_id
    where ps.user_id = ${userId} and uc.quantity > 0 and ps.slot <= ${size}
    order by ps.slot
  `);
  const ids = [...new Set(rows.map((r) => r.card_id))];
  const views = await applyLooks(db, userId, await loadCardViews(db, ids));
  const versions = await loadSeasonVersions(db, ids);
  return rows.flatMap((r) => {
    const base = views.get(r.card_id);
    if (!base) return [];
    const v = r.season_id
      ? versions.get(r.card_id)?.find((x) => x.seasonId === r.season_id)
      : undefined;
    return [
      {
        ...(v ? withSeasonVersion(base, v) : base),
        slot: r.slot,
        copyId: Number(r.copy_id),
        finish: r.finish,
        combat: r.combat,
        vip: r.vip,
        discovered: true,
      },
    ];
  });
}

/** Cartes classiques que `owner` a et que `viewer` n'a pas (et l'inverse en nombre). */
async function comparison(db: Db, viewer: number, owner: number) {
  const { rows } = await db.execute<{ they_have: number; you_have: number }>(sql`
    with a as (select distinct card_id from user_cards where user_id = ${owner} and season_id is null),
         b as (select distinct card_id from user_cards where user_id = ${viewer} and season_id is null)
    select (select count(*)::int from a where card_id not in (select card_id from b)) as they_have,
           (select count(*)::int from b where card_id not in (select card_id from a)) as you_have
  `);
  return { theyHaveYouMiss: rows[0]!.they_have, youHaveTheyMiss: rows[0]!.you_have };
}

export async function publicProfile(
  db: Db,
  settings: Settings,
  viewer: number | null,
  username: string,
  now: Date,
) {
  const owner = await findUser(db, username);
  if (!owner) throw new ApiError(404, 'player_not_found');
  const relation = await relationOf(db, viewer, owner.id);
  const p = await profileSettings(db, owner.id);
  const visibility = profileVisibility(p.privacy, relation);
  if (visibility === 'hidden') throw new ApiError(404, 'player_not_found');
  const options = await profileOptions(db, owner.id);
  const title =
    [...options.titles].find((t) => t.ref === p.titleRef)?.label ?? options.titles[0]!.label;
  const friend = viewer && relation !== 'self' ? await friendStatus(db, viewer, owner.id) : null;
  const { rows: clanRows } = await db.execute<{
    name: string;
    tag: string;
    emblem: string;
    emblem_color: string;
  }>(sql`
    select c.name, c.tag, c.emblem, c.emblem_color from clan_members m join clans c on c.id = m.clan_id
    where m.user_id = ${owner.id}
  `);
  const clan = clanRows[0]
    ? {
        name: clanRows[0].name,
        tag: clanRows[0].tag,
        emblem: clanRows[0].emblem,
        emblemColor: clanRows[0].emblem_color,
      }
    : null;
  // Badge « Fan de … » : la franchise favorite (retours du 31/10).
  const { rows: fanRows } = await db.execute<{ slug: string }>(sql`
    select f.slug from users u join franchises f on f.id = u.favorite_franchise_id
    where u.id = ${owner.id}
  `);
  // Badge visible quand le lot est ouvert (ou pour un admin qui regarde, pendant les essais).
  const fanOn = await featureFor(db, settings, viewer, 'FEATURE_FAVORITE_BOOST');
  const fanOf = fanOn ? FAVORITE_FRANCHISES.find((f) => f.slug === fanRows[0]?.slug) : undefined;
  // Abonné Pixpedia+ (12/12) : badge et vitrine agrandie tant que la période payée court.
  const subscriber = await isSubscriber(db, owner.id, now);
  // Cadre et fond achetés : montrés seulement s'ils sont encore possédés.
  const owns = (list: { ref: string }[], ref: string | null) =>
    ref && list.some((x) => x.ref === ref) ? ref : null;
  const card = {
    username: owner.username,
    subscriber,
    frameRef: owns(options.frames, p.frameRef),
    backgroundRef: owns(options.backgrounds, p.backgroundRef),
    clan,
    fan: fanOf ? { slug: fanOf.slug, label: fanOf.label } : null,
    friend,
    avatar: p.avatar,
    avatarColor: p.avatarColor,
    // Son propre profil : l'image importée se voit avant sa validation (les autres, non).
    avatarImage:
      relation === 'self' && p.avatarSource === 'upload' && p.avatarUploadId
        ? avatarPath(p.avatarUploadId)
        : p.avatarImage,
    avatarPending: relation === 'self' ? await pendingUpload(db, owner.id) : undefined,
    title,
    /** Niveau de compte (retours D3). */
    level: (await accountLevelOf(db, settings, owner.id)).level,
    /** Pix du joueur (« Mon Pix », 25/10) : tenues et expression du profil. */
    pix: (await pixLooks(db, [owner.id])).get(owner.id) ?? null,
    relation,
    visibility,
    privacy: relation === 'self' ? p.privacy : undefined,
  };
  if (visibility === 'card') return card;
  const rating = await ratingOf(db, settings, owner.id, now);
  const ranks = (await settings.economy(null))['duel.ranking'].ranks;
  return {
    ...card,
    memberSince: owner.createdAt,
    stats: options.stats,
    duel: rating.career > 0 ? { rank: rankOf(rating.peak, ranks), rating: rating.rating } : null,
    badges: options.badges,
    showcase: await showcase(
      db,
      owner.id,
      showcaseSizeFor(subscriber, await settings.economy(null)),
    ),
    comparison: viewer && relation !== 'self' ? await comparison(db, viewer, owner.id) : null,
  };
}

/** Liste des cartes qu'il a et qui te manquent (les plus rares d'abord). */
export async function missingFrom(db: Db, viewer: number, username: string) {
  const owner = await findUser(db, username);
  if (!owner) throw new ApiError(404, 'player_not_found');
  const relation = await relationOf(db, viewer, owner.id);
  const p = await profileSettings(db, owner.id);
  if (profileVisibility(p.privacy, relation) !== 'full')
    throw new ApiError(404, 'player_not_found');
  const { rows } = await db.execute<{ card_id: number }>(sql`
    select c.id as card_id from cards c
    where c.id in (select card_id from user_cards where user_id = ${owner.id} and season_id is null)
      and c.id not in (select card_id from user_cards where user_id = ${viewer} and season_id is null)
    order by array_position(${RARITY_ORDER}, c.rarity), c.id limit 60
  `);
  const views = await loadCardViews(
    db,
    rows.map((r) => r.card_id),
  );
  return { cards: rows.flatMap((r) => views.get(r.card_id) ?? []) };
}

/** Réglages du profil (éditeur) : choix actuels, options et vitrine. */
export async function myProfile(db: Db, userId: number, ctx?: { settings: Settings; now: Date }) {
  // Vitrine : 6 emplacements, 12 pour un abonné Pixpedia+ (sans contexte : tout est montré).
  const showcaseSize = ctx ? await showcaseSizeOf(db, ctx.settings, userId, ctx.now) : SHOWCASE_MAX;
  const p = await profileSettings(db, userId);
  const options = await profileOptions(db, userId);
  const upload = p.avatarUploadId
    ? (
        await db
          .select({ id: avatarUploads.id, status: avatarUploads.status })
          .from(avatarUploads)
          .where(and(eq(avatarUploads.id, p.avatarUploadId), eq(avatarUploads.userId, userId)))
      )[0]
    : undefined;
  return {
    ...p,
    upload: upload ? { ...upload, url: avatarPath(upload.id) } : null,
    options,
    showcaseSize,
    showcase: await showcase(db, userId, showcaseSize),
  };
}

export async function updateProfile(
  db: Db,
  userId: number,
  input: ProfileUpdate,
  now: Date,
  settings?: Settings,
) {
  const options = await profileOptions(db, userId);
  if (!options.avatars.some((a) => a.ref === input.avatar))
    throw new ApiError(409, 'avatar_locked');
  if (input.titleRef && !options.titles.some((t) => t.ref === input.titleRef)) {
    throw new ApiError(409, 'title_locked');
  }
  // Objets achetés : indéfini = inchangé, `null` = retiré, sinon possédé.
  const pick = (ref: string | null | undefined, list: { ref: string }[]) => {
    if (ref === undefined || ref === null) return ref;
    if (!list.some((x) => x.ref === ref)) throw new ApiError(409, 'cosmetic_locked');
    return ref;
  };
  const frameRef = pick(input.frameRef, options.frames);
  const backgroundRef = pick(input.backgroundRef, options.backgrounds);
  const cardBackRef = pick(input.cardBackRef, options.cardBacks);
  // Photo de profil : jaquette d'une carte possédée, ou l'image importée (vue par les autres
  // seulement une fois validée).
  let avatarImage: string | null = null;
  let avatarCopyId: number | null = null;
  const current = await profileSettings(db, userId);
  if (input.avatarSource === 'card') {
    if (!input.avatarCopyId) throw new ApiError(400, 'avatar_card_missing');
    const { rows } = await db.execute<{ card_id: number }>(sql`
      select card_id from user_cards
      where id = ${input.avatarCopyId} and user_id = ${userId} and quantity > 0
    `);
    if (!rows[0]) throw new ApiError(409, 'avatar_card_not_owned');
    const views = await applyLooks(db, userId, await loadCardViews(db, [rows[0].card_id]));
    avatarImage = views.get(rows[0].card_id)?.coverUrl ?? null;
    avatarCopyId = input.avatarCopyId;
  } else if (input.avatarSource === 'upload') {
    const [up] = current.avatarUploadId
      ? await db
          .select({ id: avatarUploads.id, status: avatarUploads.status })
          .from(avatarUploads)
          .where(
            and(eq(avatarUploads.id, current.avatarUploadId), eq(avatarUploads.userId, userId)),
          )
      : [];
    if (!up || up.status === 'rejected') throw new ApiError(409, 'avatar_upload_missing');
    avatarImage = up.status === 'approved' ? avatarPath(up.id) : null;
  }
  const copies = [...new Set(input.showcase)];
  const size = settings ? await showcaseSizeOf(db, settings, userId, now) : SHOWCASE_SIZE;
  if (copies.length > size) throw new ApiError(409, 'showcase_too_big');
  if (copies.length) {
    const { rows } = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from user_cards
      where user_id = ${userId} and quantity > 0 and id = any(${sql.param(copies)}::bigint[])
    `);
    if (rows[0]!.n !== copies.length) throw new ApiError(409, 'showcase_not_owned');
  }
  await db.transaction(async (tx) => {
    const values = {
      avatar: input.avatar,
      avatarColor: input.avatarColor,
      avatarSource: input.avatarSource,
      avatarCopyId,
      avatarImage,
      titleRef: input.titleRef,
      ...(frameRef !== undefined && { frameRef }),
      ...(backgroundRef !== undefined && { backgroundRef }),
      ...(cardBackRef !== undefined && { cardBackRef }),
      privacy: input.privacy,
      hideActivity: input.hideActivity,
      discordMention: input.discordMention,
      updatedAt: now,
    };
    await tx
      .insert(userProfiles)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: userProfiles.userId, set: values });
    await tx.delete(profileShowcase).where(eq(profileShowcase.userId, userId));
    if (copies.length) {
      await tx
        .insert(profileShowcase)
        .values(copies.map((copyId, i) => ({ userId, slot: i + 1, copyId })));
    }
  });
  return myProfile(db, userId, settings ? { settings, now } : undefined);
}

/* ---------- Amis, blocages, notifications (étape 2) ---------- */

export async function notify(
  db: Pick<Db, 'insert'>,
  userId: number,
  kind: NotificationKind,
  payload: Record<string, unknown>,
  now: Date,
) {
  await db.insert(notifications).values({ userId, kind, payload, createdAt: now });
}

async function targetOf(db: Db, userId: number, username: string) {
  const target = await findUser(db, username);
  if (!target || (await isBlocked(db, userId, target.id)))
    throw new ApiError(404, 'player_not_found');
  if (target.id === userId) throw new ApiError(409, 'friend_self');
  return target;
}

async function friendCount(db: Db, userId: number) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(friendships)
    .where(or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId)));
  return r?.n ?? 0;
}

/** Demande d'ami ; si l'autre avait déjà demandé, l'amitié est acceptée. */
export async function requestFriend(db: Db, userId: number, username: string, now: Date) {
  const target = await targetOf(db, userId, username);
  const [low, high] = pair(userId, target.id);
  const [row] = await db
    .select()
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)));
  if (row?.status === 'accepted') throw new ApiError(409, 'already_friends');
  if (row && row.requestedBy === userId) return { status: 'pending' as const };
  if (row) return acceptFriend(db, userId, username, now);
  if ((await friendCount(db, userId)) >= FRIENDS_MAX) throw new ApiError(409, 'friends_full');
  if ((await friendCount(db, target.id)) >= FRIENDS_MAX)
    throw new ApiError(409, 'friends_full_other');
  const [me] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId));
  await db.transaction(async (tx) => {
    await tx
      .insert(friendships)
      .values({ userLow: low, userHigh: high, requestedBy: userId, createdAt: now })
      .onConflictDoNothing();
    await notify(tx, target.id, 'friend_request', { from: me!.username }, now);
  });
  return { status: 'pending' as const };
}

export async function acceptFriend(db: Db, userId: number, username: string, now: Date) {
  const target = await targetOf(db, userId, username);
  const [low, high] = pair(userId, target.id);
  const updated = await db
    .update(friendships)
    .set({ status: 'accepted', acceptedAt: now })
    .where(
      and(
        eq(friendships.userLow, low),
        eq(friendships.userHigh, high),
        eq(friendships.status, 'pending'),
        eq(friendships.requestedBy, target.id),
      ),
    )
    .returning();
  if (!updated.length) throw new ApiError(404, 'request_not_found');
  const [me] = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId));
  await notify(db, target.id, 'friend_accepted', { from: me!.username }, now);
  // La demande lue n'a plus à s'afficher comme non lue.
  await db
    .update(notifications)
    .set({ readAt: now })
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.kind, 'friend_request'),
        sql`${notifications.payload}->>'from' = ${target.username}`,
        sql`${notifications.readAt} is null`,
      ),
    );
  return { status: 'accepted' as const };
}

/** Refus d'une demande, annulation de la sienne ou suppression d'un ami. */
export async function removeFriend(db: Db, userId: number, username: string) {
  const target = await findUser(db, username);
  if (!target) throw new ApiError(404, 'player_not_found');
  const [low, high] = pair(userId, target.id);
  await db
    .delete(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)));
}

export async function friendsOf(db: Db, userId: number) {
  const { rows } = await db.execute<{
    username: string;
    status: string;
    requested_by: number;
    avatar: string | null;
    avatar_color: string | null;
    avatar_image: string | null;
    since: Date;
  }>(sql`
    select u.username, f.status, f.requested_by, p.avatar, p.avatar_color, p.avatar_image,
           coalesce(f.accepted_at, f.created_at) as since
    from friendships f
    join users u on u.id = case when f.user_low = ${userId} then f.user_high else f.user_low end
    left join user_profiles p on p.user_id = u.id
    where f.user_low = ${userId} or f.user_high = ${userId}
    order by lower(u.username)
  `);
  const view = (r: (typeof rows)[number]) => ({
    username: r.username,
    avatar: r.avatar ?? 'logo',
    avatarColor: r.avatar_color ?? '#4FE3D1',
    avatarImage: r.avatar_image ?? null,
    since: r.since,
  });
  return {
    max: FRIENDS_MAX,
    friends: rows.filter((r) => r.status === 'accepted').map(view),
    incoming: rows.filter((r) => r.status === 'pending' && r.requested_by !== userId).map(view),
    outgoing: rows.filter((r) => r.status === 'pending' && r.requested_by === userId).map(view),
  };
}

/**
 * Retour #6 : les amis sont propres à chaque compte. Sur un compte du même groupe Discord, on
 * propose les amis des autres comptes du groupe (sans soi, le groupe, les liens déjà faits
 * ni les blocages), avec le compte qui les a (`via`).
 */
export async function linkedFriendSuggestions(db: Db, userId: number) {
  const others = (await groupIds(db, userId)).filter((id) => id !== userId);
  if (!others.length) return [];
  const group = sql.param([userId, ...others]);
  const { rows } = await db.execute<{
    username: string;
    via: string;
    avatar: string | null;
    avatar_color: string | null;
    avatar_image: string | null;
  }>(sql`
    select distinct on (lower(u.username)) u.username, o.username as via,
           p.avatar, p.avatar_color, p.avatar_image
    from friendships f
    join users o on o.id = any(${sql.param(others)}::int[])
                and o.id in (f.user_low, f.user_high)
    join users u on u.id = case when f.user_low = o.id then f.user_high else f.user_low end
    left join user_profiles p on p.user_id = u.id
    where f.status = 'accepted'
      and u.id <> all(${group}::int[])
      and u.banned_at is null
      and not exists (select 1 from friendships m
                      where m.user_low = least(u.id, ${userId}) and m.user_high = greatest(u.id, ${userId}))
      and not exists (select 1 from user_blocks b where (b.blocker = ${userId} and b.blocked = u.id)
                                                   or (b.blocker = u.id and b.blocked = ${userId}))
    order by lower(u.username), o.username
    limit 20
  `);
  return rows.map((r) => ({
    username: r.username,
    via: r.via,
    avatar: r.avatar ?? 'logo',
    avatarColor: r.avatar_color ?? '#4FE3D1',
    avatarImage: r.avatar_image ?? null,
  }));
}

/** Blocage : supprime l'amitié, les demandes et les défis en attente entre les deux. */
export async function blockUser(db: Db, userId: number, username: string, now: Date) {
  const target = await findUser(db, username);
  if (!target) throw new ApiError(404, 'player_not_found');
  if (target.id === userId) throw new ApiError(409, 'friend_self');
  const [low, high] = pair(userId, target.id);
  await db.transaction(async (tx) => {
    await tx
      .insert(userBlocks)
      .values({ blocker: userId, blocked: target.id, createdAt: now })
      .onConflictDoNothing();
    await tx
      .delete(friendships)
      .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)));
    await tx.execute(sql`
      update duel_challenges set status = 'cancelled'
      where status = 'pending' and ((from_user = ${userId} and to_user = ${target.id})
        or (from_user = ${target.id} and to_user = ${userId}))
    `);
  });
}

export async function unblockUser(db: Db, userId: number, username: string) {
  const target = await findUser(db, username);
  if (!target) return;
  await db
    .delete(userBlocks)
    .where(and(eq(userBlocks.blocker, userId), eq(userBlocks.blocked, target.id)));
}

export async function blockedBy(db: Db, userId: number) {
  const { rows } = await db.execute<{ username: string }>(sql`
    select u.username from user_blocks b join users u on u.id = b.blocked
    where b.blocker = ${userId} order by lower(u.username)
  `);
  return rows.map((r) => r.username);
}

/** Recherche de joueurs par pseudo (ajout d'ami), sans ceux bloqués dans un sens ou l'autre. */
export async function searchUsers(db: Db, userId: number, query: string) {
  const q = query.trim();
  if (q.length < 2) return [];
  const { rows } = await db.execute<{
    username: string;
    avatar: string | null;
    avatar_color: string | null;
    avatar_image: string | null;
    status: string | null;
    requested_by: number | null;
  }>(sql`
    select u.username, p.avatar, p.avatar_color, p.avatar_image, f.status, f.requested_by from users u
    left join user_profiles p on p.user_id = u.id
    left join friendships f on f.user_low = least(u.id, ${userId}) and f.user_high = greatest(u.id, ${userId})
    where ${nameMatches(sql.raw('u.username'), q)} and u.id <> ${userId}
      and not exists (select 1 from user_blocks b where (b.blocker = ${userId} and b.blocked = u.id)
                                                   or (b.blocker = u.id and b.blocked = ${userId}))
    order by lower(u.username) limit 10
  `);
  return rows.map((r) => ({
    username: r.username,
    avatar: r.avatar ?? 'logo',
    avatarColor: r.avatar_color ?? '#4FE3D1',
    avatarImage: r.avatar_image ?? null,
    friend:
      r.status === 'accepted'
        ? 'friend'
        : r.status === 'pending'
          ? r.requested_by === userId
            ? 'outgoing'
            : 'incoming'
          : 'none',
  }));
}

export async function listNotifications(db: Db, userId: number) {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(sql`${notifications.createdAt} desc, ${notifications.id} desc`)
    .limit(30);
  return {
    unread: rows.filter((r) => !r.readAt).length,
    items: rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      payload: r.payload,
      read: !!r.readAt,
      createdAt: r.createdAt,
    })),
  };
}

export async function unreadCount(db: Db, userId: number) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), sql`${notifications.readAt} is null`));
  return r?.n ?? 0;
}

export async function markNotificationsRead(db: Db, userId: number, now: Date) {
  await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(eq(notifications.userId, userId), sql`${notifications.readAt} is null`));
}

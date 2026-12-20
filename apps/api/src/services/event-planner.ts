import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  eventAnnouncements,
  eventApprovals,
  eventCards,
  eventCollections,
  eventMatches,
  events,
  moderationLog,
  seasons,
  type Db,
} from '@pixpedia/db';
import {
  defaultEventConfig,
  EVENT_APPROVALS_REQUIRED,
  eventAlerts,
  eventChecklist,
  eventConfigSchema,
  isEventLocked,
  type EventAnnouncementKind,
  type EventConfig,
  type EventExport,
  type EventStatus,
  type EventType,
} from '@pixpedia/shared';
import { ApiError } from '../errors';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;
export type EventRow = typeof events.$inferSelect;

/**
 * Planificateur d'événements (lot 7, §18.10) : frise commune avec les saisons, éditeur, liste
 * de contrôle, validation par un admin, programmation, export et import JSON. Outil d'admin :
 * utilisable lot fermé, pour préparer les événements à l'avance.
 */

export async function findEvent(db: Exec, code: string): Promise<EventRow> {
  const [e] = await db.select().from(events).where(eq(events.code, code.toUpperCase()));
  if (!e) throw new ApiError(404, 'event_not_found');
  return e;
}

export const configOf = (e: EventRow): EventConfig => {
  const parsed = eventConfigSchema.safeParse(e.config);
  return parsed.success ? parsed.data : defaultEventConfig(e.type as EventType);
};

export async function logEvent(
  tx: Exec,
  adminId: number,
  code: string,
  what: string,
  details: Record<string, unknown> = {},
) {
  await tx
    .insert(moderationLog)
    .values({ adminId, action: 'event', details: { code, what, ...details } });
}

/** Un changement de contenu remet un événement prêt ou programmé en brouillon (validations effacées). */
async function markChanged(tx: Exec, e: EventRow, now: Date) {
  await tx.delete(eventApprovals).where(eq(eventApprovals.eventId, e.id));
  await tx
    .update(events)
    .set({
      updatedAt: now,
      ...(e.status === 'ready' || e.status === 'scheduled' ? { status: 'draft' } : {}),
    })
    .where(eq(events.id, e.id));
}

async function seasonSpans(db: Exec) {
  const rows = await db
    .select({
      code: seasons.code,
      startsAt: seasons.startsAt,
      playEndsAt: seasons.playEndsAt,
      endsAt: seasons.endsAt,
    })
    .from(seasons)
    .where(sql`${seasons.status} <> 'draft'`)
    .orderBy(asc(seasons.startsAt));
  return rows;
}

async function counts(db: Exec, eventId: number) {
  const { rows } = await db.execute<{ matches: number; cards: number; art: number }>(sql`
    select (select count(*)::int from event_matches where event_id = ${eventId}) as matches,
           (select count(*)::int from event_cards c join event_collections k on k.id = c.collection_id
              where k.event_id = ${eventId}) as cards,
           (select count(*)::int from event_cards c join event_collections k on k.id = c.collection_id
              where k.event_id = ${eventId} and coalesce(c.artwork_ref, '') <> '') as art
  `);
  return rows[0]!;
}

async function checklistOf(db: Exec, e: EventRow, alerts: ReturnType<typeof eventAlerts>) {
  const c = await counts(db, e.id);
  const anns = await db
    .select({ kind: eventAnnouncements.kind })
    .from(eventAnnouncements)
    .where(eq(eventAnnouncements.eventId, e.id));
  const [ap] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(eventApprovals)
    .where(eq(eventApprovals.eventId, e.id));
  return eventChecklist({
    type: e.type as EventType,
    config: configOf(e),
    alerts,
    code: e.code,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    matches: c.matches,
    teamCards: c.cards,
    teamCardsWithArt: c.art,
    announcements: anns.map((a) => a.kind),
    approvals: ap?.n ?? 0,
  });
}

/** Frise : saisons en bandes, événements par-dessus, alertes, liste de contrôle de chaque événement. */
export async function eventTimeline(db: Db, now: Date) {
  const rows = await db.select().from(events).orderBy(asc(events.startsAt));
  const spans = await seasonSpans(db);
  const alerts = eventAlerts(
    rows.map((r) => ({
      code: r.code,
      status: r.status as EventStatus,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
    })),
    spans,
    now,
  );
  return {
    seasons: spans,
    alerts,
    events: await Promise.all(
      rows.map(async (r) => {
        const checklist = await checklistOf(db, r, alerts);
        return {
          code: r.code,
          name: r.name,
          type: r.type,
          status: r.status,
          startsAt: r.startsAt,
          endsAt: r.endsAt,
          rewardsAt: r.rewardsAt,
          ready: checklist.every((c) => c.ok),
          checklist,
        };
      }),
    ),
  };
}

/** Création : réglages copiés de l'événement précédent du même type, sinon ceux de départ. */
export async function createEvent(
  db: Db,
  adminId: number,
  input: { code: string; name: string; type: EventType; startsAt: Date; endsAt: Date },
  now: Date,
) {
  if (input.endsAt <= input.startsAt) throw new ApiError(400, 'event_dates');
  const code = input.code.toUpperCase();
  const [taken] = await db.select({ id: events.id }).from(events).where(eq(events.code, code));
  if (taken) throw new ApiError(409, 'event_code_taken');
  const [prev] = await db
    .select({ config: events.config })
    .from(events)
    .where(eq(events.type, input.type))
    .orderBy(desc(events.startsAt))
    .limit(1);
  const parsed = prev ? eventConfigSchema.safeParse(prev.config) : null;
  const config = parsed?.success ? parsed.data : defaultEventConfig(input.type);
  return db.transaction(async (tx) => {
    const [e] = await tx
      .insert(events)
      .values({
        code,
        name: input.name,
        type: input.type,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        rewardsAt: new Date(input.endsAt.getTime() + 86_400_000),
        config,
        createdBy: adminId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await logEvent(tx, adminId, code, 'create', { type: input.type });
    return e!;
  });
}

/** Détail pour l'éditeur : tout le contenu et la liste de contrôle. */
export async function eventDetail(db: Db, code: string, now: Date) {
  const e = await findEvent(db, code);
  const timeline = await eventTimeline(db, now);
  const matches = await db
    .select()
    .from(eventMatches)
    .where(eq(eventMatches.eventId, e.id))
    .orderBy(asc(eventMatches.startsAt), asc(eventMatches.id));
  const collections = await db
    .select()
    .from(eventCollections)
    .where(eq(eventCollections.eventId, e.id))
    .orderBy(asc(eventCollections.idx), asc(eventCollections.id));
  const cards = collections.length
    ? await db
        .select()
        .from(eventCards)
        .where(
          sql`${eventCards.collectionId} = any(${sql.param(collections.map((c) => c.id))}::int[])`,
        )
        .orderBy(asc(eventCards.id))
    : [];
  const announcements = await db
    .select()
    .from(eventAnnouncements)
    .where(eq(eventAnnouncements.eventId, e.id))
    .orderBy(asc(eventAnnouncements.at));
  const approvals = await db.execute<{ username: string }>(sql`
    select u.username from event_approvals a join users u on u.id = a.admin_id where a.event_id = ${e.id}
  `);
  return {
    event: { ...e, config: configOf(e) },
    locked: isEventLocked(e.status as EventStatus),
    checklist: timeline.events.find((x) => x.code === e.code)!.checklist,
    alerts: timeline.alerts,
    matches,
    collections: collections.map((c) => ({
      ...c,
      cards: cards.filter((k) => k.collectionId === c.id),
    })),
    announcements,
    approvedBy: approvals.rows.map((r) => r.username),
  };
}

/** Onglet Général et réglages. Lancé : seuls le nom et le texte de présentation changent. */
export async function updateEvent(
  db: Db,
  adminId: number,
  code: string,
  patch: {
    name?: string;
    description?: string;
    startsAt?: Date;
    endsAt?: Date;
    rewardsAt?: Date;
    config?: EventConfig;
  },
  now: Date,
) {
  const e = await findEvent(db, code);
  const locked = isEventLocked(e.status as EventStatus);
  const content = patch.startsAt || patch.endsAt || patch.rewardsAt || patch.config;
  if (locked && content) throw new ApiError(409, 'event_locked');
  const startsAt = patch.startsAt ?? e.startsAt;
  const endsAt = patch.endsAt ?? e.endsAt;
  const rewardsAt = patch.rewardsAt ?? e.rewardsAt ?? endsAt;
  if (endsAt <= startsAt || rewardsAt < endsAt) throw new ApiError(400, 'event_dates');
  await db.transaction(async (tx) => {
    await tx
      .update(events)
      .set({
        ...(patch.name ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(content ? { startsAt, endsAt, rewardsAt } : {}),
        ...(patch.config ? { config: patch.config } : {}),
        updatedAt: now,
      })
      .where(eq(events.id, e.id));
    if (content) await markChanged(tx, e, now);
    await logEvent(tx, adminId, e.code, 'update', { fields: Object.keys(patch) });
  });
}

export async function deleteEvent(db: Db, adminId: number, code: string) {
  const e = await findEvent(db, code);
  if (e.status !== 'draft' && e.status !== 'ready') throw new ApiError(409, 'event_locked');
  await db.transaction(async (tx) => {
    await tx.delete(events).where(eq(events.id, e.id));
    await logEvent(tx, adminId, e.code, 'delete');
  });
}

/** Matchs (esport). Avant le lancement : liste remplacée en entier. */
export async function replaceMatches(
  db: Db,
  adminId: number,
  code: string,
  list: {
    phase: string;
    startsAt: Date;
    teamA: string;
    teamB: string;
    outsider: 'a' | 'b' | null;
  }[],
  now: Date,
) {
  const e = await findEvent(db, code);
  if (e.type !== 'esport') throw new ApiError(409, 'event_not_esport');
  if (isEventLocked(e.status as EventStatus)) throw new ApiError(409, 'event_locked');
  await db.transaction(async (tx) => {
    await tx.delete(eventMatches).where(eq(eventMatches.eventId, e.id));
    if (list.length)
      await tx.insert(eventMatches).values(list.map((m) => ({ ...m, eventId: e.id })));
    await markChanged(tx, e, now);
    await logEvent(tx, adminId, e.code, 'matches', { count: list.length });
  });
}

/**
 * Pendant l'événement : ajouter un match (phases suivantes) ou corriger un match pas encore
 * commencé (équipes connues au fil du tournoi, horaire). Jamais un match commencé.
 */
export async function upsertMatch(
  db: Db,
  adminId: number,
  code: string,
  id: number | null,
  m: { phase: string; startsAt: Date; teamA: string; teamB: string; outsider: 'a' | 'b' | null },
  now: Date,
) {
  const e = await findEvent(db, code);
  if (e.type !== 'esport') throw new ApiError(409, 'event_not_esport');
  if (e.status === 'ended') throw new ApiError(409, 'event_locked');
  if (m.startsAt <= now && isEventLocked(e.status as EventStatus))
    throw new ApiError(409, 'match_started');
  await db.transaction(async (tx) => {
    if (id === null) {
      await tx.insert(eventMatches).values({ ...m, eventId: e.id });
    } else {
      const [cur] = await tx
        .select()
        .from(eventMatches)
        .where(and(eq(eventMatches.id, id), eq(eventMatches.eventId, e.id)))
        .for('update');
      if (!cur) throw new ApiError(404, 'match_not_found');
      if (cur.startsAt <= now || cur.status !== 'scheduled')
        throw new ApiError(409, 'match_started');
      await tx.update(eventMatches).set(m).where(eq(eventMatches.id, id));
    }
    if (!isEventLocked(e.status as EventStatus)) await markChanged(tx, e, now);
    await logEvent(tx, adminId, e.code, id === null ? 'match_add' : 'match_edit', { id });
  });
}

/** Collections et cartes d'équipe. Lancé : seuls les visuels et les noms changent (pas le nombre). */
export async function replaceCollections(
  db: Db,
  adminId: number,
  code: string,
  list: { name: string; cards: { name: string; artworkRef: string | null }[] }[],
  now: Date,
) {
  const e = await findEvent(db, code);
  if (e.type !== 'esport') throw new ApiError(409, 'event_not_esport');
  const locked = isEventLocked(e.status as EventStatus);
  await db.transaction(async (tx) => {
    const current = await tx
      .select()
      .from(eventCollections)
      .where(eq(eventCollections.eventId, e.id))
      .orderBy(asc(eventCollections.idx), asc(eventCollections.id));
    if (locked) {
      // Les cartes déjà obtenues par les joueurs restent : on renomme et on change les visuels.
      if (current.length !== list.length) throw new ApiError(409, 'event_locked');
      for (const [i, col] of current.entries()) {
        const cards = await tx
          .select()
          .from(eventCards)
          .where(eq(eventCards.collectionId, col.id))
          .orderBy(asc(eventCards.id));
        if (cards.length !== list[i]!.cards.length) throw new ApiError(409, 'event_locked');
        await tx
          .update(eventCollections)
          .set({ name: list[i]!.name })
          .where(eq(eventCollections.id, col.id));
        for (const [j, card] of cards.entries()) {
          await tx.update(eventCards).set(list[i]!.cards[j]!).where(eq(eventCards.id, card.id));
        }
      }
    } else {
      await tx.delete(eventCollections).where(eq(eventCollections.eventId, e.id));
      for (const [idx, col] of list.entries()) {
        const [c] = await tx
          .insert(eventCollections)
          .values({ eventId: e.id, name: col.name, idx })
          .returning();
        if (col.cards.length) {
          await tx.insert(eventCards).values(col.cards.map((k) => ({ ...k, collectionId: c!.id })));
        }
      }
      await markChanged(tx, e, now);
    }
    await logEvent(tx, adminId, e.code, 'collections', { count: list.length });
  });
}

/** Annonces (texte et heure). Toujours modifiables tant qu'elles ne sont pas parties. */
export async function replaceAnnouncements(
  db: Db,
  adminId: number,
  code: string,
  list: { kind: EventAnnouncementKind; at: Date; text: string }[],
) {
  const e = await findEvent(db, code);
  await db.transaction(async (tx) => {
    await tx
      .delete(eventAnnouncements)
      .where(and(eq(eventAnnouncements.eventId, e.id), sql`${eventAnnouncements.sentAt} is null`));
    if (list.length)
      await tx.insert(eventAnnouncements).values(list.map((a) => ({ ...a, eventId: e.id })));
    await logEvent(tx, adminId, e.code, 'announcements', { count: list.length });
  });
}

/** Validation « prêt » : la liste de contrôle (hors validations) doit être complète. */
export async function approveEvent(db: Db, adminId: number, code: string, now: Date) {
  const e = await findEvent(db, code);
  if (e.status !== 'draft' && e.status !== 'ready') throw new ApiError(409, 'event_locked');
  const timeline = await eventTimeline(db, now);
  const missing = timeline.events
    .find((x) => x.code === e.code)!
    .checklist.filter((c) => !c.ok && c.key !== 'approvals');
  if (missing.length)
    throw new ApiError(409, 'event_not_ready', { missing: missing.map((m) => m.key) });
  await db.transaction(async (tx) => {
    await tx
      .insert(eventApprovals)
      .values({ eventId: e.id, adminId, approvedAt: now })
      .onConflictDoNothing();
    const [ap] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(eventApprovals)
      .where(eq(eventApprovals.eventId, e.id));
    if ((ap?.n ?? 0) >= EVENT_APPROVALS_REQUIRED)
      await tx.update(events).set({ status: 'ready' }).where(eq(events.id, e.id));
    await logEvent(tx, adminId, e.code, 'approve');
  });
}

/** Programmer un événement prêt (ouverture automatique), ou le repasser en brouillon. */
export async function setEventStatus(
  db: Db,
  adminId: number,
  code: string,
  to: 'scheduled' | 'draft',
  now: Date,
) {
  const e = await findEvent(db, code);
  if (to === 'scheduled' && e.status !== 'ready') throw new ApiError(409, 'event_not_ready');
  if (to === 'draft' && e.status !== 'ready' && e.status !== 'scheduled')
    throw new ApiError(409, 'event_locked');
  await db.transaction(async (tx) => {
    if (to === 'draft') await markChanged(tx, e, now);
    else
      await tx
        .update(events)
        .set({ status: 'scheduled', updatedAt: now })
        .where(eq(events.id, e.id));
    await logEvent(tx, adminId, e.code, `status_${to}`);
  });
}

/** Export JSON (dupliquer d'une année sur l'autre : dates et annonces relatives au début). */
export async function exportEvent(db: Db, code: string, now: Date): Promise<EventExport> {
  const d = await eventDetail(db, code, now);
  const e = d.event;
  return {
    version: 1,
    type: e.type as EventType,
    code: e.code,
    name: e.name,
    description: e.description,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    rewardsAt: e.rewardsAt ?? e.endsAt,
    config: e.config,
    announcements: d.announcements.map((a) => ({
      kind: a.kind as EventAnnouncementKind,
      offsetHours: Math.round((a.at.getTime() - e.startsAt.getTime()) / 3_600_000),
      text: a.text,
    })),
    matches: d.matches.map((m) => ({
      phase: m.phase,
      startsAt: m.startsAt,
      teamA: m.teamA,
      teamB: m.teamB,
      outsider: (m.outsider as 'a' | 'b' | null) ?? null,
    })),
    collections: d.collections.map((c) => ({
      name: c.name,
      cards: c.cards.map((k) => ({ name: k.name, artworkRef: k.artworkRef })),
    })),
  };
}

/**
 * Import : crée un brouillon à partir d'un export. `startsAt` décale tout l'événement (matchs
 * et annonces gardent leur écart avec l'ouverture).
 */
export async function importEvent(
  db: Db,
  adminId: number,
  data: EventExport,
  opts: { code?: string; startsAt?: Date },
  now: Date,
) {
  const shift = opts.startsAt ? opts.startsAt.getTime() - data.startsAt.getTime() : 0;
  const at = (d: Date) => new Date(d.getTime() + shift);
  const e = await createEvent(
    db,
    adminId,
    {
      code: opts.code ?? data.code,
      name: data.name,
      type: data.type,
      startsAt: at(data.startsAt),
      endsAt: at(data.endsAt),
    },
    now,
  );
  await db.transaction(async (tx) => {
    await tx
      .update(events)
      .set({ description: data.description, rewardsAt: at(data.rewardsAt), config: data.config })
      .where(eq(events.id, e.id));
    if (data.matches.length) {
      await tx
        .insert(eventMatches)
        .values(data.matches.map((m) => ({ ...m, startsAt: at(m.startsAt), eventId: e.id })));
    }
    for (const [idx, col] of data.collections.entries()) {
      const [c] = await tx
        .insert(eventCollections)
        .values({ eventId: e.id, name: col.name, idx })
        .returning();
      if (col.cards.length)
        await tx.insert(eventCards).values(col.cards.map((k) => ({ ...k, collectionId: c!.id })));
    }
    if (data.announcements.length) {
      await tx.insert(eventAnnouncements).values(
        data.announcements.map((a) => ({
          eventId: e.id,
          kind: a.kind,
          at: new Date(at(data.startsAt).getTime() + a.offsetHours * 3_600_000),
          text: a.text,
        })),
      );
    }
    await logEvent(tx, adminId, e.code, 'import');
  });
  return { code: e.code };
}

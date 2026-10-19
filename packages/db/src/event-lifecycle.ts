import { and, eq, sql } from 'drizzle-orm';
import {
  defaultEventConfig,
  eventConfigSchema,
  nextEventStatus,
  type EventConfig,
  type EventStatus,
  type EventType,
} from '@pixpedia/shared';
import type { Db } from './client';
import { botConfigured, enqueueBotEvent } from './bot-webhooks';
import {
  eventAnnouncements,
  eventParticipants,
  events,
  moderationLog,
  userCosmetics,
} from './schema';

const configOf = (e: typeof events.$inferSelect): EventConfig => {
  const p = eventConfigSchema.safeParse(e.config);
  return p.success ? p.data : defaultEventConfig(e.type as EventType);
};

/**
 * Récompenses de fin d'événement (§18.5, §18.10) : cosmétique de participation pour chaque
 * participant, puis cosmétiques par palier (esport : collections complétées ; communautaire :
 * objectif atteint). Une fois par joueur (`event_participants.rewarded_at`), références uniques.
 */
export async function grantEventRewards(db: Db, e: typeof events.$inferSelect, now: Date) {
  const cfg = configOf(e);
  const goalReached =
    e.type === 'community' && cfg.goal
      ? (
          await db.execute<{ total: number }>(
            sql`select coalesce(sum(contribution), 0)::int as total from event_participants where event_id = ${e.id}`,
          )
        ).rows[0]!.total >= cfg.goal.target
      : false;
  const { rows } = await db.execute<{ user_id: number; completed: number }>(sql`
    select p.user_id,
      (select count(*)::int from event_collections k where k.event_id = ${e.id}
         and not exists (select 1 from event_cards c where c.collection_id = k.id
           and not exists (select 1 from user_event_cards u where u.event_card_id = c.id and u.user_id = p.user_id))
         and exists (select 1 from event_cards c where c.collection_id = k.id)) as completed
    from event_participants p where p.event_id = ${e.id} and p.rewarded_at is null
  `);
  let granted = 0;
  for (const r of rows) {
    const count = e.type === 'esport' ? r.completed : goalReached ? 1 : 0;
    const refs: { ref: string; kind: string }[] = [];
    if (cfg.rewards.participation) {
      refs.push({
        ref: `event:${e.code}:participation:${cfg.rewards.participation}`,
        kind: cfg.rewards.participation,
      });
    }
    for (const t of cfg.rewards.tiers) {
      if (count < t.count) continue;
      refs.push({ ref: `event:${e.code}:${t.count}:${t.cosmetic}`, kind: t.cosmetic });
      if (t.title) refs.push({ ref: `event:${e.code}:${t.count}:title`, kind: 'title' });
    }
    await db.transaction(async (tx) => {
      for (const x of refs) {
        await tx
          .insert(userCosmetics)
          .values({ userId: r.user_id, cosmeticRef: x.ref, kind: x.kind, obtainedAt: now })
          .onConflictDoNothing();
      }
      await tx
        .update(eventParticipants)
        .set({ rewardedAt: now })
        .where(and(eq(eventParticipants.eventId, e.id), eq(eventParticipants.userId, r.user_id)));
      await tx.execute(sql`
        insert into notifications (user_id, kind, payload, created_at)
        values (${r.user_id}, 'event_rewards', ${JSON.stringify({ event: e.name, code: e.code, count: refs.length })}::jsonb, ${now})
      `);
    });
    granted++;
  }
  return granted;
}

/**
 * Job `event-lifecycle` : statuts (programmé → en cours → résultats → terminé, aux dates
 * prévues), récompenses à la fin, annonces dues vers Discord (`DISCORD_ANNOUNCE_WEBHOOK` ;
 * sans webhook, elles attendent). Sans effet à sec.
 */
export async function runEventLifecycle(
  db: Db,
  now: Date,
  opts: {
    dryRun?: boolean;
    log?: (m: string) => void;
    webhook?: string;
    fetch?: typeof fetch;
  } = {},
) {
  const log = opts.log ?? (() => {});
  const report: Record<string, string> = {};
  const rows = await db
    .select()
    .from(events)
    .where(sql`${events.status} in ('scheduled', 'active', 'results')`);
  for (const e of rows) {
    const next = nextEventStatus(
      {
        status: e.status as EventStatus,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        rewardsAt: e.rewardsAt ?? e.endsAt,
      },
      now,
    );
    if (next === e.status) continue;
    report[e.code] = `${e.status} → ${next}`;
    if (opts.dryRun) continue;
    await db.update(events).set({ status: next, updatedAt: now }).where(eq(events.id, e.id));
    await db.insert(moderationLog).values({
      adminId: null,
      action: 'event',
      details: { code: e.code, what: 'status', from: e.status, to: next },
    });
    if (next === 'ended') {
      const n = await grantEventRewards(db, e, now);
      report[e.code] += ` (${n} récompensés)`;
    }
  }

  const due = await db.execute<{ id: number; text: string; code: string; kind: string }>(sql`
    select a.id, a.text, e.code, a.kind from event_announcements a join events e on e.id = a.event_id
    where a.sent_at is null and a.at <= ${now} and e.status in ('scheduled', 'active', 'results', 'ended')
  `);
  const url = opts.webhook ?? process.env.DISCORD_ANNOUNCE_WEBHOOK;
  let sent = 0;
  // Bot branché (et pas de webhook imposé) : l'annonce part par lui, dans #événements.
  if (due.rows.length && !opts.webhook && botConfigured() && !opts.dryRun) {
    for (const a of due.rows) {
      await db.transaction(async (tx) => {
        await enqueueBotEvent(
          tx,
          'announcement',
          { title: a.code, body: a.text, by: 'Pixpedia', channel: 'événements' },
          now,
          `event_announcement:${a.id}`,
        );
        await tx
          .update(eventAnnouncements)
          .set({ sentAt: now })
          .where(eq(eventAnnouncements.id, a.id));
      });
      sent++;
    }
  } else if (due.rows.length && url && !opts.dryRun) {
    const fetcher = opts.fetch ?? fetch;
    for (const a of due.rows) {
      const res = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: a.text.slice(0, 1900), allowed_mentions: { parse: [] } }),
      });
      if (!res.ok) {
        log(`[événements] annonce ${a.code} ${a.kind} : HTTP ${res.status}`);
        continue;
      }
      await db
        .update(eventAnnouncements)
        .set({ sentAt: now })
        .where(eq(eventAnnouncements.id, a.id));
      sent++;
    }
  } else if (due.rows.length) {
    log(
      `[événements] ${due.rows.length} annonce(s) due(s)${url ? '' : ', en attente du webhook Discord'}.`,
    );
  }
  return { transitions: report, announcements: sent };
}

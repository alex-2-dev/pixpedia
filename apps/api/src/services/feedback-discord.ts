import { sql } from 'drizzle-orm';
import { enqueueBotEvent, type Db } from '@pixpedia/db';
import {
  FEEDBACK_ATTACHMENT_MAX_BYTES,
  FEEDBACK_ATTACHMENTS_MAX,
  FEEDBACK_IMAGE_TYPES,
  feedbackLimitReached,
  feedbackTopicTags,
  forumTagsFor,
  feedbackStatusMessage,
  type FeedbackStatus,
} from '@pixpedia/shared';
import { ApiError } from '../errors';
import { userForDiscord } from './linked-accounts';

export interface DiscordFeedbackInput {
  threadId: string;
  title: string;
  body: string;
  tags: string[];
  discordId: string;
  username: string;
  attachments: { name: string; mime: string; data: string }[];
}

/**
 * Post du forum #bugs → retour du dashboard (retours D6). Un retour par fil (rejoué = même
 * numéro), 5 posts par jour et par membre, captures de 5 Mo au plus, compte en jeu lié
 * (principal du groupe) s'il existe.
 */
export async function recordDiscordFeedback(
  db: Db,
  input: DiscordFeedbackInput,
  now: Date,
): Promise<{ id: number; replayed: boolean }> {
  const { rows: existing } = await db.execute<{ id: number }>(
    sql`select id from feedback where discord_thread_id = ${input.threadId}`,
  );
  if (existing[0]) return { id: Number(existing[0].id), replayed: true };
  const { rows: recent } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from feedback
    where discord_user_id = ${input.discordId}
      and created_at > ${now.toISOString()}::timestamptz - interval '1 day'
  `);
  if (feedbackLimitReached(recent[0]!.n)) throw new ApiError(429, 'feedback_daily_limit');
  const files = input.attachments.slice(0, FEEDBACK_ATTACHMENTS_MAX).map((a) => ({
    ...a,
    bytes: Buffer.from(a.data, 'base64'),
  }));
  for (const f of files) {
    if (!(FEEDBACK_IMAGE_TYPES as readonly string[]).includes(f.mime)) {
      throw new ApiError(400, 'feedback_attachment_type');
    }
    if (f.bytes.length > FEEDBACK_ATTACHMENT_MAX_BYTES) {
      throw new ApiError(413, 'feedback_attachment_too_big');
    }
  }
  const userId = await userForDiscord(db, input.discordId);
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(sql`
      insert into feedback (user_id, kind, message, title, tags, source, discord_user_id,
        discord_username, discord_thread_id, created_at)
      values (${userId}, 'bug', ${input.body.slice(0, 4000) || input.title}, ${input.title.slice(0, 200)},
        ${sql.param(feedbackTopicTags(input.tags))}::text[], 'discord', ${input.discordId},
        ${input.username.slice(0, 60)}, ${input.threadId}, ${now.toISOString()}::timestamptz)
      returning id
    `);
    const id = Number(rows[0]!.id);
    for (const f of files) {
      await tx.execute(sql`
        insert into feedback_attachments (feedback_id, name, mime, size, data)
        values (${id}, ${f.name.slice(0, 120)}, ${f.mime}, ${f.bytes.length}, ${f.bytes})
      `);
    }
    return { id, replayed: false };
  });
}

/**
 * Statut changé dans le dashboard : le bot met à jour le tag du post et répond dans le fil
 * (webhook signé `feedback_status`). Rien pour un retour venu du jeu.
 */
export async function notifyFeedbackStatus(
  db: Db | Parameters<Parameters<Db['transaction']>[0]>[0],
  id: number,
  status: FeedbackStatus,
  now: Date,
) {
  const { rows } = await db.execute<{
    discord_thread_id: string | null;
    tags: string[];
    merged_into: number | null;
  }>(sql`select discord_thread_id, tags, merged_into from feedback where id = ${id}`);
  const f = rows[0];
  if (!f?.discord_thread_id) return;
  await enqueueBotEvent(
    db,
    'feedback_status',
    {
      threadId: f.discord_thread_id,
      status,
      tags: forumTagsFor(f.tags ?? [], status),
      message: feedbackStatusMessage(status, f.merged_into ? Number(f.merged_into) : null),
    },
    now,
  );
}

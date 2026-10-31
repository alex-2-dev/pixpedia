import {
  FEEDBACK_ATTACHMENT_MAX_BYTES,
  FEEDBACK_ATTACHMENTS_MAX,
  FEEDBACK_IMAGE_TYPES,
  isFeedbackChannel,
} from '@pixpedia/shared';
import type { FeedbackSubmission } from './api';

/** Pièce jointe d'un post Discord (ce qui compte pour un retour). */
export interface PostAttachment {
  name: string;
  contentType: string | null;
  size: number;
  url: string;
}

/**
 * Pièces jointes gardées pour un retour (retours D6) : images seulement, 5 Mo au plus, 4 au plus.
 * Les autres sont ignorées (le membre est prévenu).
 */
export function keptAttachments(list: readonly PostAttachment[]): {
  kept: PostAttachment[];
  skipped: number;
} {
  const kept = list
    .filter(
      (a) =>
        (FEEDBACK_IMAGE_TYPES as readonly string[]).includes(a.contentType ?? '') &&
        a.size <= FEEDBACK_ATTACHMENT_MAX_BYTES,
    )
    .slice(0, FEEDBACK_ATTACHMENTS_MAX);
  return { kept, skipped: list.length - kept.length };
}

/** Corps envoyé à l'API pour un nouveau post du forum #bugs. */
export function feedbackSubmission(o: {
  threadId: string;
  title: string;
  content: string;
  tagNames: string[];
  authorId: string;
  authorName: string;
  files: { name: string; mime: string; data: Buffer }[];
  channel?: string;
  backfill?: boolean;
}): FeedbackSubmission {
  return {
    ...(o.channel ? { channel: o.channel } : {}),
    ...(o.backfill ? { backfill: true } : {}),
    threadId: o.threadId,
    title: o.title.slice(0, 200) || 'Sans titre',
    body: o.content.slice(0, 4000),
    tags: o.tagNames.slice(0, 10),
    discordId: o.authorId,
    username: o.authorName.slice(0, 60),
    attachments: o.files.map((f) => ({
      name: f.name.slice(0, 200),
      mime: f.mime,
      data: f.data.toString('base64'),
    })),
  };
}

/**
 * Message écrit par un membre (texte ou réponse), avec du contenu (retour #18 du 31/10) : les
 * messages système de Discord (« fil créé », épinglage, message de départ d'un fil…) et les
 * messages vides ne deviennent ni un retour ni une réponse. `type` : `MessageType` de discord.js.
 */
export function isMemberMessage(m: { type: number; content: string; attachmentCount: number }) {
  // 0 = Default, 19 = Reply.
  return (m.type === 0 || m.type === 19) && (!!m.content.trim() || m.attachmentCount > 0);
}

/**
 * Message qui fait partie d'une conversation de retour (31/10) : réponse dans un fil des
 * forums #bugs / #suggestions (hors message de départ), ou réponse à un message d'un salon bêta.
 * Renvoie l'identifiant du retour (fil ou message de départ), sinon `null`.
 */
export function conversationRoot(m: {
  id: string;
  /** Fil du forum où le message est posté (avec son salon parent). */
  thread: { id: string; parentName: string | null; parentIsForum: boolean } | null;
  channelName: string | null;
  /** Message auquel il répond (salons bêta). */
  replyTo: string | null;
}): string | null {
  if (m.thread) {
    if (m.id === m.thread.id) return null; // message de départ : c'est le retour lui-même
    if (m.thread.parentIsForum && isFeedbackChannel(m.thread.parentName)) return m.thread.id;
    // Fil ouvert depuis un message d'un salon bêta : le fil porte l'id du message de départ.
    if (!m.thread.parentIsForum && isFeedbackChannel(m.thread.parentName)) return m.thread.id;
    return null;
  }
  if (isFeedbackChannel(m.channelName) && m.replyTo) return m.replyTo;
  return null;
}

/** Réponse du bot dans le fil après l'envoi. */
export function feedbackReceipt(r: { id: number } | { error: string }, skipped: number): string {
  if ('error' in r) {
    return r.error === 'feedback_daily_limit'
      ? '⏳ Tu as déjà envoyé 50 retours aujourd’hui : celui-ci n’est pas transmis. Réessaie demain.'
      : '⚠️ Ce signalement n’a pas pu être transmis à l’équipe. Un modérateur va le relayer.';
  }
  return `📥 Bien reçu : retour n° ${r.id} transmis à l’équipe.${
    skipped ? ` (${skipped} pièce(s) jointe(s) ignorée(s) : images de 5 Mo au plus.)` : ''
  }`;
}

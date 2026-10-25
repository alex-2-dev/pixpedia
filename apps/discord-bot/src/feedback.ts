import {
  FEEDBACK_ATTACHMENT_MAX_BYTES,
  FEEDBACK_ATTACHMENTS_MAX,
  FEEDBACK_IMAGE_TYPES,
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
}): FeedbackSubmission {
  return {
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

/** Réponse du bot dans le fil après l'envoi. */
export function feedbackReceipt(r: { id: number } | { error: string }, skipped: number): string {
  if ('error' in r) {
    return r.error === 'feedback_daily_limit'
      ? '⏳ Tu as déjà envoyé 5 signalements aujourd’hui : celui-ci n’est pas transmis. Réessaie demain.'
      : '⚠️ Ce signalement n’a pas pu être transmis à l’équipe. Un modérateur va le relayer.';
  }
  return `📥 Bien reçu : retour n° ${r.id} transmis à l’équipe.${
    skipped ? ` (${skipped} pièce(s) jointe(s) ignorée(s) : images de 5 Mo au plus.)` : ''
  }`;
}

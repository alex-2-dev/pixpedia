/**
 * Retours de la bêta (§ retours D6) : bouton « Signaler un bug » du jeu et forum #bugs de
 * Discord, réunis dans la page Bêta → Retours du dashboard. Statuts synchronisés avec le tag du
 * post Discord.
 */
export const FEEDBACK_STATUSES = ['new', 'in_progress', 'done', 'rejected', 'duplicate'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'Nouveau',
  in_progress: 'En cours',
  done: 'Corrigé',
  rejected: 'Refusé',
  duplicate: 'Doublon',
};

/** Tag du forum #bugs pour chaque statut (`server-layout.json`). */
export const FEEDBACK_STATUS_TAGS: Record<FeedbackStatus, string> = {
  new: 'nouveau',
  in_progress: 'en cours',
  done: 'corrigé',
  rejected: 'refusé',
  duplicate: 'doublon',
};

/** Anti-spam : 5 posts par jour et par membre ; captures de 5 Mo au plus, 4 par retour. */
export const FEEDBACK_DAILY_LIMIT = 5;
export const FEEDBACK_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const FEEDBACK_ATTACHMENTS_MAX = 4;
export const FEEDBACK_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

/** Tags d'un post sans les tags de statut (gérés par le dashboard). */
export function feedbackTopicTags(tags: readonly string[]): string[] {
  const status = new Set(Object.values(FEEDBACK_STATUS_TAGS));
  return tags.filter((t) => !status.has(t)).slice(0, 5);
}

/** Tags à poser sur le post Discord : ceux du membre, plus le tag du statut. */
export function forumTagsFor(tags: readonly string[], status: FeedbackStatus): string[] {
  return [...feedbackTopicTags(tags), FEEDBACK_STATUS_TAGS[status]];
}

/** Message du bot dans le fil quand le statut change. */
export function feedbackStatusMessage(status: FeedbackStatus, mergedInto?: number | null): string {
  switch (status) {
    case 'in_progress':
      return '🔧 Pris en charge : on s’en occupe.';
    case 'done':
      return '✅ Corrigé ! Merci pour le signalement.';
    case 'rejected':
      return '🚫 Pas retenu pour le moment.';
    case 'duplicate':
      return mergedInto
        ? `🔁 Déjà signalé : suivi dans le retour n° ${mergedInto}.`
        : '🔁 Déjà signalé ailleurs.';
    default:
      return '📥 Bien reçu.';
  }
}

/** Le membre a-t-il atteint sa limite du jour ? */
export function feedbackLimitReached(postsLast24h: number): boolean {
  return postsLast24h >= FEEDBACK_DAILY_LIMIT;
}

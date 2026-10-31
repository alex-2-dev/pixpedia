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

/**
 * Garde-fou anti-spam : 50 nouveaux retours par jour et par membre (relevé le 31/10, les vrais
 * joueurs ne l'atteignent jamais ; l'historique récupéré n'est pas compté). Captures de 5 Mo
 * au plus, 4 par retour.
 */
export const FEEDBACK_DAILY_LIMIT = 50;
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

/**
 * Salons Discord qui remontent dans les retours (31/10) : forums #bugs et #suggestions (un
 * retour par post, réponses du fil en conversation), salons #bêta-retours et #bêta-bugs (un
 * retour par message, réponses à ce message en conversation).
 */
export const FEEDBACK_CHANNELS = {
  bugs: { kind: 'bug', forum: true, label: '#bugs', extraTags: [] },
  suggestions: { kind: 'idea', forum: true, label: '#suggestions', extraTags: [] },
  'bêta-retours': { kind: 'other', forum: false, label: '#bêta-retours', extraTags: ['bêta'] },
  'bêta-bugs': { kind: 'bug', forum: false, label: '#bêta-bugs', extraTags: ['bêta'] },
} as const;
export type FeedbackChannel = keyof typeof FEEDBACK_CHANNELS;
export const FEEDBACK_CHANNEL_NAMES = Object.keys(FEEDBACK_CHANNELS) as FeedbackChannel[];

export const isFeedbackChannel = (name: string | null | undefined): name is FeedbackChannel =>
  !!name && name in FEEDBACK_CHANNELS;

/** Type du retour : celui du salon ; une suggestion taguée « équilibrage » devient `balance`. */
export function feedbackKindFor(
  channel: FeedbackChannel,
  tags: readonly string[],
): 'bug' | 'idea' | 'balance' | 'other' {
  if (channel === 'suggestions' && tags.includes('équilibrage')) return 'balance';
  return FEEDBACK_CHANNELS[channel].kind;
}

/** Titre d'un retour venu d'un message (salons bêta) : sa première ligne, 80 caractères. */
export function feedbackTitleFromMessage(content: string): string {
  const line =
    content
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? '';
  return (line.length > 80 ? `${line.slice(0, 79)}…` : line) || 'Sans titre';
}

import type { EconomyConfig } from './economy';

/**
 * Comptes liés (§25.3.1, décision du 18/10/2026) : jusqu'à `maxAccounts` comptes Pixpedia par
 * compte Discord (le « groupe »), un compte principal, et des règles contre les comptes mules.
 * Réglages : clé `linkedAccounts` d'`economy_config`. Fonctions pures, requêtes dans l'API
 * (`services/linked-accounts.ts`).
 */
export type LinkedAccountsConfig = EconomyConfig['linkedAccounts'];

export type LinkError =
  | 'link_group_full'
  | 'link_cooldown'
  | 'link_other_group'
  | 'twitch_other_group'
  | 'oauth_linked_elsewhere';

/** Fin du délai après une déliaison (`null` = délai levé par un admin). */
export function cooldownUntil(
  cfg: LinkedAccountsConfig,
  c: { unlinkedAt: Date; liftedAt: Date | null },
): Date | null {
  if (c.liftedAt) return null;
  return new Date(c.unlinkedAt.getTime() + cfg.cooldownDays * 86_400_000);
}

/** Délai en cours le plus long parmi `cooldowns` (ceux qui s'appliquent), sinon `null`. */
export function activeCooldown(
  cfg: LinkedAccountsConfig,
  cooldowns: readonly { unlinkedAt: Date; liftedAt: Date | null }[],
  now: Date,
): Date | null {
  let until: Date | null = null;
  for (const c of cooldowns) {
    const end = cooldownUntil(cfg, c);
    if (end && end > now && (!until || end > until)) until = end;
  }
  return until;
}

/**
 * Le compte peut-il rejoindre le groupe Discord `discordId` ?
 * - déjà dans ce groupe : rien à faire ;
 * - dans un autre groupe : il faut d'abord délier ;
 * - délié d'un autre Discord il y a moins de 30 jours : délai ;
 * - groupe complet ;
 * - son Twitch est partagé avec un compte d'un autre groupe.
 */
export function canLinkDiscord(
  cfg: LinkedAccountsConfig,
  o: {
    discordId: string;
    /** Groupe actuel du compte. */
    currentDiscordId: string | null;
    /** Comptes déjà dans le groupe visé (sans celui-ci). */
    groupSize: number;
    /** Fin du délai qui empêche ce compte de rejoindre un autre Discord. */
    cooldown: Date | null;
    /** Groupes des autres comptes qui partagent le Twitch de ce compte (`null` = sans Discord). */
    twitchPeerGroups: readonly (string | null)[];
  },
): LinkError | 'already' | null {
  if (o.currentDiscordId === o.discordId) return 'already';
  if (o.currentDiscordId) return 'link_other_group';
  if (o.cooldown) return 'link_cooldown';
  if (o.groupSize >= cfg.maxAccounts) return 'link_group_full';
  if (o.twitchPeerGroups.some((g) => g !== o.discordId)) return 'twitch_other_group';
  return null;
}

/**
 * Le compte peut-il lier ce Twitch ? Un Twitch par compte ; un même Twitch peut servir à
 * plusieurs comptes **du même groupe Discord**, jamais à des comptes de groupes différents (ni
 * à un compte sans Discord en plus d'un autre). Délai de 30 jours après une déliaison ailleurs.
 */
export function canLinkTwitch(o: {
  /** Groupe Discord du compte (`null` = sans Discord). */
  group: string | null;
  /** Groupes des autres comptes qui ont déjà ce Twitch. */
  peerGroups: readonly (string | null)[];
  cooldown: Date | null;
}): LinkError | null {
  if (o.cooldown) return 'link_cooldown';
  if (!o.peerGroups.length) return null;
  if (o.group === null) return 'oauth_linked_elsewhere';
  if (o.peerGroups.some((g) => g !== o.group)) return 'twitch_other_group';
  return null;
}

/**
 * Changements de compte principal encore possibles : `primaryChangesPerSeason` par saison,
 * illimités hors saison (`Infinity`).
 */
export function primaryChangesLeft(
  cfg: LinkedAccountsConfig,
  state: { seasonId: number | null; count: number },
  currentSeasonId: number | null,
): number {
  if (currentSeasonId === null) return Infinity;
  if (state.seasonId !== currentSeasonId) return cfg.primaryChangesPerSeason;
  return Math.max(0, cfg.primaryChangesPerSeason - state.count);
}

/** Seul le compte principal d'un groupe est classé ; un compte sans Discord l'est aussi. */
export const isRankedAccount = (link: { isPrimary: boolean } | null) => !link || link.isPrimary;

export const LINKED_TRADE_MESSAGE =
  'Les échanges entre tes comptes liés ne sont possibles qu’avec des doublons.';

/**
 * Échange entre comptes liés : chaque exemplaire cédé doit être un doublon (il en reste au
 * moins un de la même édition chez celui qui le donne). Vrai si tout va bien.
 */
export function linkedTradeOk(
  side: readonly { quantity: number; given: number; lockedQuantity?: number }[],
): boolean {
  return side.every((c) => c.given >= 1 && c.quantity - (c.lockedQuantity ?? 0) - c.given >= 1);
}

/**
 * Pronostic d'un groupe : une seule réponse par match. Le premier choix d'un compte du groupe
 * s'impose : un autre choix est refusé, le même passe.
 */
export function groupPick(
  existing: readonly ('a' | 'b')[],
  pick: 'a' | 'b',
): { ok: true; pick: 'a' | 'b' } | { ok: false; pick: 'a' | 'b' } {
  const first = existing[0];
  if (!first || first === pick) return { ok: true, pick };
  return { ok: false, pick: first };
}

/**
 * Clans : parmi les comptes d'un même groupe présents dans le clan, seul celui entré le
 * premier compte pour le coffre et les objectifs collectifs.
 */
export function clanCountingMember(
  members: readonly { userId: number; joinedAt: Date }[],
): number | null {
  let best: { userId: number; joinedAt: Date } | null = null;
  for (const m of members) {
    if (
      !best ||
      m.joinedAt < best.joinedAt ||
      (+m.joinedAt === +best.joinedAt && m.userId < best.userId)
    ) {
      best = m;
    }
  }
  return best?.userId ?? null;
}

/** Les 5 règles rappelées sur l'écran « Mes comptes liés ». */
export const LINKED_RULES = [
  'Échanges entre tes comptes : seulement des doublons, carte contre carte.',
  'Pas de vente ni de parrainage entre tes comptes.',
  'Un seul pronostic par match pour tous tes comptes.',
  'Seul ton compte principal ★ est classé et reçoit les récompenses par personne.',
  'Une sanction grave s’applique à tous tes comptes liés.',
] as const;

/**
 * Droits du dashboard admin (partie B). Un seul hook côté API vérifie, pour chaque route
 * `/admin/*`, la permission donnée par `permissionFor` : une route inconnue est refusée.
 */
export const USER_ROLES = ['player', 'readonly', 'moderator', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const STAFF_ROLES = ['readonly', 'moderator', 'admin'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const isStaff = (role: string): role is StaffRole =>
  (STAFF_ROLES as readonly string[]).includes(role);

export const ROLE_LABELS: Record<UserRole, string> = {
  player: 'Joueur',
  readonly: 'Lecture seule',
  moderator: 'Modérateur',
  admin: 'Admin',
};

export const PERMISSIONS = [
  'stats.read',
  'log.read',
  'moderation.read',
  'moderation.write',
  'players.read',
  'players.write',
  'players.sanction',
  'players.balance',
  'players.reset',
  'catalogue.read',
  'catalogue.write',
  'seasons.read',
  'seasons.write',
  'events.read',
  'events.write',
  'economy.read',
  'economy.write',
  'payments.read',
  'payments.write',
  'duel.read',
  'duel.write',
  'discord.read',
  'discord.moderate',
  'discord.write',
  'beta.read',
  'beta.write',
  'config.read',
  'config.write',
  'staff.roles',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MODERATOR: readonly Permission[] = [
  'stats.read',
  'log.read',
  'moderation.read',
  'moderation.write',
  'players.read',
  'players.write',
  'players.sanction',
  'discord.read',
  'discord.moderate',
];
const READONLY: readonly Permission[] = ['stats.read', 'log.read'];

export function can(role: string, permission: Permission): boolean {
  if (role === 'admin') return true;
  if (role === 'moderator') return MODERATOR.includes(permission);
  if (role === 'readonly') return READONLY.includes(permission);
  return false;
}

/** Permission de lecture et d'écriture par section (`/admin/<section>/…`). */
const SECTIONS: Record<string, [Permission, Permission]> = {
  home: ['stats.read', 'stats.read'],
  alerts: ['stats.read', 'stats.read'],
  search: ['stats.read', 'stats.read'],
  summary: ['moderation.read', 'moderation.write'],
  reports: ['moderation.read', 'moderation.write'],
  quarantine: ['moderation.read', 'moderation.write'],
  games: ['moderation.read', 'moderation.write'],
  review: ['moderation.read', 'moderation.write'],
  avatars: ['moderation.read', 'moderation.write'],
  moderation: ['moderation.read', 'moderation.write'],
  log: ['log.read', 'log.read'],
  players: ['players.read', 'players.write'],
  referrals: ['players.read', 'players.write'],
  // Dons de cartes (12/12) : historique pour l'équipe de modération, don réservé aux admins.
  gifts: ['players.read', 'players.balance'],
  links: ['discord.read', 'discord.moderate'],
  bot: ['discord.read', 'discord.write'],
  discord: ['discord.read', 'discord.write'],
  catalogue: ['catalogue.read', 'catalogue.write'],
  translations: ['catalogue.read', 'catalogue.write'],
  seasons: ['seasons.read', 'seasons.write'],
  events: ['events.read', 'events.write'],
  economy: ['economy.read', 'economy.write'],
  odds: ['economy.read', 'economy.write'],
  // Octets (chantier B) : admins seulement (ni modérateur ni lecture seule).
  payments: ['payments.read', 'payments.write'],
  duel: ['duel.read', 'duel.write'],
  feedback: ['beta.read', 'beta.write'],
  invites: ['beta.read', 'beta.write'],
  beta: ['beta.read', 'beta.write'],
  help: ['beta.read', 'beta.write'],
  pix: ['config.read', 'config.write'],
  stats: ['stats.read', 'stats.read'],
  flags: ['config.read', 'config.write'],
  jobs: ['config.read', 'config.write'],
  config: ['config.read', 'config.write'],
  staff: ['staff.roles', 'staff.roles'],
};

/** Cas particuliers (plus stricts que leur section). */
const OVERRIDES: [RegExp, Permission][] = [
  [/^POST \/admin\/links\/sanction$/, 'players.sanction'],
  [/^POST \/admin\/players\/[^/]+\/(ban|unban|sanction)$/, 'players.sanction'],
  [/^POST \/admin\/players\/[^/]+\/balance$/, 'players.balance'],
  [/^POST \/admin\/players\/[^/]+\/reset$/, 'players.reset'],
  [/^(PUT|POST) \/admin\/players\/[^/]+\/role$/, 'staff.roles'],
  // Accès à la bêta (13/12) : comme un rôle, réservé à qui gère l'équipe.
  [/^PUT \/admin\/players\/[^/]+\/beta-tester$/, 'staff.roles'],
];

/**
 * Permission d'une route admin (`url` = gabarit de la route, ex. `/admin/events/:code`).
 * `null` : route inconnue, refusée par défaut.
 */
export function permissionFor(method: string, url: string): Permission | null {
  const m = method.toUpperCase();
  const key = `${m} ${url.split('?')[0]}`;
  for (const [re, p] of OVERRIDES) if (re.test(key)) return p;
  const section = /^\/admin\/([^/]+)/.exec(url)?.[1];
  const pair = section ? SECTIONS[section] : undefined;
  if (!pair) return null;
  return m === 'GET' || m === 'HEAD' ? pair[0] : pair[1];
}

/**
 * Actions sensibles : un code de double authentification de moins de 5 minutes est redemandé
 * (bannissement, remise à zéro, solde, bascule de saison, export, rôles).
 */
const SENSITIVE: RegExp[] = [
  /^POST \/admin\/links\/sanction$/,
  /^POST \/admin\/players\/[^/]+\/(ban|sanction|reset|balance|role)$/,
  /^PUT \/admin\/players\/[^/]+\/(role|beta-tester)$/,
  /^POST \/admin\/seasons\/[^/]+\/status$/,
  /^POST \/admin\/seasons\/[^/]+\/beta-reset$/,
  /^GET \/admin\/[^?]*export[^?]*$/,
  /^GET \/admin\/log\.csv$/,
  // Don de cartes de l'équipe (12/12), aperçu compris.
  /^POST \/admin\/gifts$/,
  // Argent réel : remboursement manuel et déblocage des paiements.
  /^POST \/admin\/payments\/[^/]+\/refund$/,
  /^POST \/admin\/payments\/users\/[^/]+\/unblock$/,
];
export const REAUTH_SECONDS = 300;
export function needsReauth(method: string, url: string): boolean {
  const key = `${method.toUpperCase()} ${url.split('?')[0]}`;
  return SENSITIVE.some((re) => re.test(key));
}

/** Sessions admin : 8 h, sans prolongation. */
export const ADMIN_SESSION_HOURS = 8;

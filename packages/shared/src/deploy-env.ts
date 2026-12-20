/**
 * Environnements de mise en ligne (13/12, `docs/plan-beta-separee.md`) : le jeu (`prod`, play.pixpedia.fr)
 * et la bêta séparée (`beta`, beta.pixpedia.fr), qui tourne avec le code en avance sur une copie de la
 * base du jeu. La bêta n'envoie jamais d'email ni de message Discord, n'encaisse jamais de vrai
 * paiement et garde sa propre session (sinon se connecter à la bêta déconnecterait du jeu).
 */
export type DeployEnv = 'prod' | 'beta';

/** Lu dans `PIXPEDIA_ENV` ; absent ou inconnu = `prod` (le jeu, le dev et les tests). */
export function deployEnv(env: Record<string, string | undefined>): DeployEnv {
  return env.PIXPEDIA_ENV?.trim() === 'beta' ? 'beta' : 'prod';
}

/** Cookie de session du jeu ; la bêta en a un autre, limité à son hôte. */
export const GAME_SESSION_COOKIE = 'pixpedia_session';
export const BETA_SESSION_COOKIE = 'pixpedia_beta_session';

/**
 * Jobs coupés sur la bêta : tout ce qui parle au monde extérieur (IGDB, Discord, LibreTranslate,
 * emails d'admins) ou qui ne sert à rien sur une copie remplacée chaque nuit.
 */
export const BETA_DISABLED_JOBS = [
  'igdb-sync',
  'discord-drops',
  'bot-webhooks',
  'translate',
  'preregistration-purge',
  'admin-requests',
  'pack-notices',
] as const;

/** Variables qui ne doivent jamais être présentes sur la bêta (envoi vers l'extérieur). */
export const BETA_FORBIDDEN_VARS = [
  'COOKIE_DOMAIN',
  'SMTP_HOST',
  'DISCORD_BOT_TOKEN',
  'DISCORD_BOT_WEBHOOK_SECRET',
  'TWITCH_CLIENT_SECRET',
  // Notifications du téléphone : jamais depuis la bêta (copie des joueurs du jeu).
  'VAPID_PRIVATE_KEY',
  // Annonces Discord directes, webhooks vers le bot, traductions : jamais depuis la bêta.
  'DISCORD_ADMIN_WEBHOOK',
  'DISCORD_ANNOUNCE_WEBHOOK',
  'DISCORD_DROPS_WEBHOOK',
  'DISCORD_BOT_WEBHOOK_URL',
  'LIBRETRANSLATE_URL',
  // Liaisons Discord et Twitch : effacées à chaque synchro, donc coupées sur la bêta.
  'DISCORD_CLIENT_SECRET',
  'TWITCH_OAUTH_CLIENT_SECRET',
] as const;

/**
 * Problèmes de configuration de la bêta (vide = démarrage autorisé). Appelé au démarrage de l'API
 * et du worker de la bêta : une seule erreur et le service refuse de démarrer.
 */
export function betaEnvProblems(env: Record<string, string | undefined>): string[] {
  if (deployEnv(env) !== 'beta') return [];
  const problems: string[] = [];
  for (const key of BETA_FORBIDDEN_VARS) {
    if (env[key]?.trim()) problems.push(`${key} ne doit pas être défini sur la bêta`);
  }
  if (env.SESSION_COOKIE_NAME?.trim() !== BETA_SESSION_COOKIE) {
    problems.push(`SESSION_COOKIE_NAME doit valoir ${BETA_SESSION_COOKIE} sur la bêta`);
  }
  const stripe = env.STRIPE_SECRET_KEY?.trim();
  if (stripe && !/^(sk|rk)_test_/.test(stripe)) {
    problems.push('STRIPE_SECRET_KEY : clé de test seulement sur la bêta');
  }
  return problems;
}

/** Sur la bêta, seuls les testeurs choisis au dashboard et les admins entrent ; sur le jeu, tout le monde. */
export function canEnterEnv(env: DeployEnv, user: { role: string; betaTester: boolean }): boolean {
  return env === 'prod' || user.role === 'admin' || user.betaTester;
}

/** Nom du cookie de session pour cet environnement (`SESSION_COOKIE_NAME`, sinon celui du jeu). */
export function sessionCookieName(env: Record<string, string | undefined>): string {
  return env.SESSION_COOKIE_NAME?.trim() || GAME_SESSION_COOKIE;
}

/**
 * Domaine du cookie de session (12/12, sous-domaines) : `COOKIE_DOMAIN=pixpedia.fr` partage la
 * session entre `beta.` et `play.` (le joueur reste connecté au passage de la bêta à la S1).
 * Absent = cookie limité à l'hôte (dev, tests). Le cookie du dashboard admin n'en tient jamais
 * compte : il reste limité à `admin.pixpedia.fr`.
 */
export const cookieDomain = (): string | undefined =>
  process.env.COOKIE_DOMAIN?.trim() || undefined;

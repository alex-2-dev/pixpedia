/**
 * Sous-domaines (12/12) : la bêta vit sur `beta.pixpedia.fr` jusqu'au lancement de la S1, puis le
 * jeu passe sur `play.pixpedia.fr`. Avant le lancement, `play.` montre le compte à rebours et la
 * pré-inscription ; après, `beta.` renvoie vers `play.` (même chemin). Le lancement est la date
 * d'ouverture de la pré-inscription (`preregistration.openedAt`, réglable dans le dashboard).
 */
export interface LaunchGateInput {
  /** Hôte de la page (`location.hostname`). */
  host: string;
  /** Hôte du jeu après le lancement (`play.pixpedia.fr`) ; absent = pas d'écran de lancement. */
  playHost?: string;
  /** Hôte de la bêta (`beta.pixpedia.fr`) ; absent = pas de renvoi après le lancement. */
  betaHost?: string;
  /** Date de lancement (ISO), `null` = pas encore fixée (donc pas lancé). */
  openedAt: string | null;
  now: Date;
  /** Les admins jouent sur `play.` avant le lancement (tests). */
  isAdmin: boolean;
  /** Chemin dans l'appli, sans la base (`/preinscription/confirmer`). */
  path: string;
}

export type LaunchGate =
  { kind: 'game' } | { kind: 'countdown' } | { kind: 'redirect'; url: string };

/** Pages toujours ouvertes sur `play.` avant le lancement (liens des emails, pages légales). */
export const LAUNCH_GATE_OPEN_PATHS = [
  '/preinscription',
  '/connexion',
  '/mot-de-passe-oublie',
  '/mentions-legales',
  '/confidentialite',
  '/cgu',
  '/cgv',
  '/partenaires',
  '/rendu',
] as const;

export function isLaunched(openedAt: string | null, now: Date): boolean {
  if (!openedAt) return false;
  const t = Date.parse(openedAt);
  return Number.isFinite(t) && now.getTime() >= t;
}

export function launchGate(i: LaunchGateInput): LaunchGate {
  const launched = isLaunched(i.openedAt, i.now);
  if (i.playHost && i.host === i.playHost && !launched && !i.isAdmin) {
    const open = LAUNCH_GATE_OPEN_PATHS.some((p) => i.path === p || i.path.startsWith(`${p}/`));
    return open ? { kind: 'game' } : { kind: 'countdown' };
  }
  if (i.betaHost && i.playHost && i.host === i.betaHost && launched) {
    return { kind: 'redirect', url: `https://${i.playHost}${i.path}` };
  }
  return { kind: 'game' };
}

/** Temps restant découpé pour l'affichage (jours, heures, minutes, secondes), jamais négatif. */
export function countdownParts(target: string, now: Date) {
  const ms = Math.max(0, Date.parse(target) - now.getTime());
  const s = Math.floor(ms / 1000);
  return {
    days: Math.floor(s / 86_400),
    hours: Math.floor((s % 86_400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
    done: ms === 0,
  };
}

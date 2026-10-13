/**
 * Horloge du stock de packs côté front (spec §8.2). Le serveur reste la référence : le front
 * ne fait que décompter jusqu'au prochain pack, puis redemande le stock au serveur.
 */

/**
 * Décalage entre l'horloge du serveur et celle de l'appareil (ms), estimé au milieu de
 * l'aller-retour réseau. À ajouter à `Date.now()` pour obtenir l'heure du serveur.
 */
export function clockOffset(serverTime: string, sentAt: number, receivedAt: number): number {
  return Date.parse(serverTime) - (sentAt + receivedAt) / 2;
}

/** Temps restant avant `target` (ms, jamais négatif), à l'heure du serveur. */
export function remainingMs(target: string, deviceNow: number, offset: number): number {
  return Math.max(0, Date.parse(target) - (deviceNow + offset));
}

/**
 * Nouvel essai quand le décompte est fini mais que le serveur n'a pas encore ajouté le pack
 * (léger décalage restant) : 2 s, 5 s, puis toutes les 15 s.
 */
export function retryDelayMs(attempt: number): number {
  return [2000, 5000][attempt] ?? 15_000;
}

/** Packs arrivés entre deux lectures du stock (pour le toast « +N packs »). */
export function packsGained(before: number | undefined, after: number): number {
  return before === undefined ? 0 : Math.max(0, after - before);
}

/** « 4:07 » (arrondi à la seconde supérieure), ou « 1:02:03 » au-delà d'une heure. */
export function formatRemaining(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

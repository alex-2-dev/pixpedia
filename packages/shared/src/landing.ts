import { RARITY_KEYS, type Rarity } from './constants';
import { isLaunched } from './launch-gate';

/**
 * Page d'accueil de pixpedia.fr (12/12) : où mènent les boutons. Avant le lancement de la S1,
 * « Se pré-inscrire » ouvre play. (compte à rebours et formulaire) et « Se connecter » la bêta ;
 * après, tout mène à play.
 */
export function landingLinks(
  openedAt: string | null,
  now: Date,
  hosts = { play: 'play.pixpedia.fr', beta: 'beta.pixpedia.fr' },
) {
  const play = `https://${hosts.play}/`;
  const beta = `https://${hosts.beta}/`;
  if (isLaunched(openedAt, now)) {
    return { launched: true, primary: play, login: `${play}connexion`, beta: null };
  }
  return { launched: false, primary: play, login: `${beta}connexion`, beta };
}

/** « à l'instant », « il y a 12 min », « il y a 3 h », « il y a 2 j ». */
export function agoLabel(iso: string, now: Date): string {
  const min = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `il y a ${h} h` : `il y a ${Math.floor(h / 24)} j`;
}

/**
 * Seuil d'affichage du nombre de pré-inscrits sur la page d'accueil : en dessous, le chiffre dessert
 * la page plus qu'il ne rassure, il reste masqué.
 */
export const PREREG_DISPLAY_MIN = 50;

export function showPreregCount(count: number, min = PREREG_DISPLAY_MIN): boolean {
  return count >= min;
}

/**
 * Page du catalogue tirée au hasard pour la vitrine de la page d'accueil : seulement parmi les pages
 * complètes (la dernière, incomplète, donnerait moins de cartes que prévu), au plus `maxPages`
 * (pas de grand OFFSET pour rien). `r` dans [0, 1[.
 */
export function pickCataloguePage(
  total: number,
  size: number,
  maxPages: number,
  r: number,
): number {
  const pages = Math.min(maxPages, Math.max(1, Math.floor(total / size)));
  return 1 + Math.floor(r * pages);
}

/** Cartes au plus par appel à `GET /catalogue/sample` (un pack de démonstration en a 5). */
export const SAMPLE_MAX = 6;

/** `rarities=starter,starter,boss` → liste de raretés ; `null` si vide, trop longue ou inconnue. */
export function parseSampleRarities(raw: unknown): Rarity[] | null {
  if (typeof raw !== 'string' || !raw) return null;
  const list = raw.split(',');
  if (list.length > SAMPLE_MAX) return null;
  return list.every((r): r is Rarity => (RARITY_KEYS as readonly string[]).includes(r))
    ? list
    : null;
}

/**
 * Emplacements du pool du pack standard (`draw_pool`, `idx` de 1 à n par rareté) à lire pour un
 * échantillon : un par rareté demandée, jamais deux fois le même, dans l'ordre de la demande.
 * Une rareté vide ou épuisée est sautée. `randomInt(max)` rend un entier dans [0, max[.
 */
export function sampleSlots(
  wanted: readonly Rarity[],
  counts: Partial<Record<Rarity, number>>,
  randomInt: (max: number) => number,
): { rarity: Rarity; idx: number }[] {
  const taken = new Map<Rarity, Set<number>>();
  const out: { rarity: Rarity; idx: number }[] = [];
  for (const rarity of wanted) {
    const n = counts[rarity] ?? 0;
    const used = taken.get(rarity) ?? new Set<number>();
    if (used.size >= n) continue;
    // Tirage parmi les emplacements encore libres (pas de nouvel essai au hasard).
    let k = randomInt(n - used.size);
    let idx = 1;
    for (; idx <= n; idx++) {
      if (used.has(idx)) continue;
      if (k-- === 0) break;
    }
    used.add(idx);
    taken.set(rarity, used);
    out.push({ rarity, idx });
  }
  return out;
}

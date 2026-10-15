/**
 * Remakes, remasters, portages et éditions commerciales (Deluxe, Gold, GOTY… : `version_parent`
 * IGDB) fusionnés en éditions de la carte d'origine (spec §3.3 bis). Une famille = l'original et
 * toutes ses versions ; une seule carte, celle de la racine.
 */

export type EditionKind = 'original' | 'remake' | 'remaster' | 'port' | 'version';

export interface EditionNode {
  id: number;
  year: number | null;
  /** Le jeu peut devenir une carte (statut `eligible`). */
  eligible: boolean;
  /** `merge_override` : décision manuelle de garder ce jeu en carte à part. */
  keepSeparate?: boolean;
}

export interface EditionEdge {
  parentId: number;
  childId: number;
  kind: Exclude<EditionKind, 'original'>;
}

export interface EditionFamilies {
  /** Racine (la carte) de chaque membre d'une famille, racine comprise. */
  rootOf: Map<number, number>;
  /** Type d'édition de chaque membre (`original` pour la racine). */
  kindOf: Map<number, EditionKind>;
}

/**
 * Regroupe les jeux en familles. Règles :
 * - une version suit son original (s'il en a plusieurs, le plus petit id) ;
 * - les chaînes (portage d'un remaster) remontent jusqu'au premier original ;
 * - si l'original ne peut pas être une carte, la version éligible la plus ancienne devient la
 *   carte de la famille ;
 * - `keepSeparate` coupe le lien : le jeu reste une carte à part (avec ses propres versions) ;
 * - une famille sans aucun jeu éligible n'a pas de carte (absente du résultat).
 */
export function resolveEditions(
  nodes: readonly EditionNode[],
  edges: readonly EditionEdge[],
): EditionFamilies {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parentOf = new Map<number, EditionEdge>();
  for (const e of [...edges].sort((a, b) => a.parentId - b.parentId)) {
    if (e.parentId === e.childId || !byId.has(e.parentId) || !byId.has(e.childId)) continue;
    if (byId.get(e.childId)!.keepSeparate || parentOf.has(e.childId)) continue;
    parentOf.set(e.childId, e);
  }

  // Original le plus haut d'une chaîne ; dans une boucle de liens (données IGDB incohérentes),
  // le plus petit id de la boucle, quel que soit le point de départ.
  const topOf = (id: number): number => {
    const path: number[] = [];
    let cur = id;
    while (parentOf.has(cur) && !path.includes(cur)) {
      path.push(cur);
      cur = parentOf.get(cur)!.parentId;
    }
    if (!path.includes(cur)) return cur;
    return Math.min(...path.slice(path.indexOf(cur)));
  };

  const members = new Map<number, number[]>();
  for (const n of nodes) {
    const top = topOf(n.id);
    let list = members.get(top);
    if (!list) members.set(top, (list = []));
    list.push(n.id);
  }

  const rootOf = new Map<number, number>();
  const kindOf = new Map<number, EditionKind>();
  for (const [top, ids] of members) {
    let root = top;
    if (!byId.get(top)!.eligible) {
      const eligible = ids
        .map((id) => byId.get(id)!)
        .filter((n) => n.eligible)
        .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.id - b.id);
      if (!eligible.length) continue;
      root = eligible[0]!.id;
    }
    for (const id of ids) {
      rootOf.set(id, root);
      // Le vrai original garde son type même s'il n'est pas la carte de la famille.
      kindOf.set(id, id === root || id === top ? 'original' : (parentOf.get(id)?.kind ?? 'remake'));
    }
  }
  return { rootOf, kindOf };
}

export interface EditionCandidate {
  /** Jeu de la version (la racine = l'original de la carte). */
  gameId: number;
  votes: number;
}

/**
 * Édition tirée pour une carte (spec §3.3 bis) : au hasard parmi l'original et ses versions, en
 * proportion de leurs votes (au moins 1 chacun). `randomInt(max)` renvoie 0..max-1.
 */
export function pickEdition(
  candidates: readonly EditionCandidate[],
  randomInt: (max: number) => number,
): number {
  if (candidates.length === 1) return candidates[0]!.gameId;
  const sorted = [...candidates].sort((a, b) => a.gameId - b.gameId);
  const weights = sorted.map((c) => Math.max(1, Math.round(c.votes)));
  let roll = randomInt(weights.reduce((a, b) => a + b, 0));
  for (let i = 0; i < sorted.length; i++) {
    roll -= weights[i]!;
    if (roll < 0) return sorted[i]!.gameId;
  }
  return sorted.at(-1)!.gameId;
}

/** Bandeau d'édition d'un exemplaire : « REMAKE · 2019 », plateformes, « ORIGINAL 1998 ». */
export interface EditionView {
  gameId: number;
  kind: Exclude<EditionKind, 'original'>;
  name: string;
  year: number | null;
  /** Plateformes principales de l'édition (abréviations), ex. « PS5 · PC ». */
  platforms: string | null;
  /** Année de l'original. */
  originalYear: number | null;
}

/**
 * Éditions possédées d'une carte, pour le classeur (spec, classeur) : un joueur peut avoir le
 * même jeu en Normale, Holo, Full art, Saison, Combat, Arène, VIP.
 * - mode complet : une vignette par édition, éditions d'un jeu collées dans un ordre fixe ;
 * - mode compact : une vignette par jeu, l'édition choisie par le joueur ou la meilleure.
 */

export const COPY_EDITIONS = [
  'normal',
  'holo',
  'fullart',
  'season',
  'combat',
  'arena',
  'vip',
] as const;
export type CopyEdition = (typeof COPY_EDITIONS)[number];

/** Ordre des vignettes d'un même jeu en mode complet. */
export const EDITION_GROUP_ORDER: readonly CopyEdition[] = COPY_EDITIONS;
/** « Meilleure » édition, affichée par défaut en mode compact. */
export const EDITION_BEST_ORDER: readonly CopyEdition[] = [
  'fullart',
  'holo',
  'arena',
  'vip',
  'season',
  'combat',
  'normal',
];

export const EDITION_LABELS: Record<CopyEdition, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  season: 'Saison',
  combat: 'Combat',
  arena: 'Arène',
  vip: 'VIP',
};

/** Vues du classeur. */
export const CODEX_VIEWS = ['compact', 'full'] as const;
export type CodexView = (typeof CODEX_VIEWS)[number];

/** Édition d'un exemplaire (ligne `user_cards`). */
export function copyEdition(copy: {
  finish: string;
  seasonId?: number | null;
  combat?: boolean;
  vip?: boolean;
}): CopyEdition {
  if (copy.seasonId) return 'season';
  if (copy.combat) return 'combat';
  if (copy.vip) return 'vip';
  if (copy.finish === 'arena' || copy.finish === 'holo') return copy.finish;
  if (copy.finish === 'fullart' || copy.finish === 'full_art') return 'fullart';
  return 'normal';
}

export interface EditionCopy {
  copyId: number;
  edition: CopyEdition;
  quantity: number;
}

/** Une édition possédée : ses exemplaires (libres, liés, forgés) regroupés. */
export interface EditionGroup {
  edition: CopyEdition;
  /** Exemplaire qui représente l'édition (le premier rencontré). */
  copyId: number;
  copyIds: number[];
  quantity: number;
}

/** Éditions d'une carte, dans l'ordre du mode complet (Normale → … → VIP). */
export function groupEditions(copies: readonly EditionCopy[]): EditionGroup[] {
  const groups = new Map<CopyEdition, EditionGroup>();
  for (const c of copies) {
    const g = groups.get(c.edition);
    if (g) {
      g.copyIds.push(c.copyId);
      g.quantity += c.quantity;
    } else {
      groups.set(c.edition, {
        edition: c.edition,
        copyId: c.copyId,
        copyIds: [c.copyId],
        quantity: c.quantity,
      });
    }
  }
  return EDITION_GROUP_ORDER.flatMap((e) => (groups.has(e) ? [groups.get(e)!] : []));
}

/** Meilleure édition possédée (Full art > Holo > Arène > VIP > Saison > Combat > Normale). */
export function bestEdition(editions: readonly CopyEdition[]): CopyEdition {
  return EDITION_BEST_ORDER.find((e) => editions.includes(e)) ?? 'normal';
}

/**
 * Édition affichée en mode compact : celle du filtre d'édition s'il y en a un (forcée), sinon
 * celle choisie par le joueur (s'il l'a encore), sinon la meilleure.
 */
export function displayedEdition(
  groups: readonly EditionGroup[],
  preferredCopyId: number | null | undefined,
  filter?: readonly CopyEdition[],
): EditionGroup {
  const candidates = filter?.length ? groups.filter((g) => filter.includes(g.edition)) : groups;
  const pool = candidates.length ? candidates : groups;
  if (!filter?.length && preferredCopyId) {
    const chosen = pool.find((g) => g.copyIds.includes(preferredCopyId));
    if (chosen) return chosen;
  }
  const best = bestEdition(pool.map((g) => g.edition));
  return pool.find((g) => g.edition === best)!;
}

import type { DuelEvent, Side } from './engine';

/** Carte en jeu juste avant la résolution d'un tour. */
export interface FieldRef {
  uid: number;
  cardId: number;
}

export interface DestroyedUnit {
  side: Side;
  uid: number;
  cardId: number;
  /** Dégâts reçus pendant le tour. */
  damage: number;
}

/**
 * Cartes détruites pendant un tour (retours de test A3) : leur identité vient de la pose du tour,
 * ou de la carte qui était déjà en jeu avant. Sert à les montrer avant de les retirer.
 */
export function destroyedThisTurn(
  events: readonly DuelEvent[],
  before: readonly [FieldRef | null, FieldRef | null],
): DestroyedUnit[] {
  const posed = new Map<number, number>();
  for (const e of events) if (e.type === 'pose') posed.set(e.uid, e.cardId);
  const out: DestroyedUnit[] = [];
  for (const e of events) {
    if (e.type !== 'destroyed') continue;
    const cardId =
      posed.get(e.uid) ?? (before[e.side]?.uid === e.uid ? before[e.side]!.cardId : null);
    if (cardId === null) continue;
    const damage = events.reduce(
      (n, h) => (h.type === 'hit' && h.from !== e.side ? n + h.damage : n),
      0,
    );
    out.push({ side: e.side, uid: e.uid, cardId, damage });
  }
  return out;
}

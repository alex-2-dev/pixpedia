/**
 * Aide du constructeur de deck (§23.0, retours de test A2) : budget restant, cartes qui ne
 * rentrent plus, et message « Il te reste X de budget pour Y cartes, soit environ Z par carte ».
 */
export interface DeckBudget {
  /** Budget encore disponible (jamais négatif). */
  remaining: number;
  /** Cartes encore à ajouter pour un deck complet. */
  slots: number;
  /** Budget moyen par carte restante (une décimale), `null` si le deck est complet. */
  perCard: number | null;
  /** Deck réglementaire (taille et budget). */
  valid: boolean;
}

export function deckBudget(o: {
  count: number;
  cost: number;
  deckSize: number;
  budget: number;
}): DeckBudget {
  const remaining = Math.max(0, o.budget - o.cost);
  const slots = Math.max(0, o.deckSize - o.count);
  return {
    remaining,
    slots,
    perCard: slots ? Math.round((remaining / slots) * 10) / 10 : null,
    valid: o.count === o.deckSize && o.cost <= o.budget,
  };
}

/**
 * Pourquoi une carte ne peut plus entrer dans le deck (`null` = elle rentre). On garde de quoi
 * finir le deck : chaque carte restante coûte au moins `minCost` (la moins chère disponible).
 */
export function cardBlockReason(cardCost: number, b: DeckBudget, minCost: number): string | null {
  if (b.slots === 0) return 'Deck complet';
  if (cardCost > b.remaining) return `Trop chère : il reste ${b.remaining} de budget`;
  const reserve = (b.slots - 1) * minCost;
  if (cardCost > b.remaining - reserve) {
    return `Trop chère pour finir le deck : garde au moins ${reserve} pour les ${b.slots - 1} autres cartes`;
  }
  return null;
}

export function budgetMessage(b: DeckBudget): string {
  if (!b.slots)
    return b.valid ? 'Deck complet et dans le budget.' : 'Deck complet, mais trop cher.';
  return `Il te reste ${b.remaining} de budget pour ${b.slots} carte${b.slots > 1 ? 's' : ''}, soit environ ${String(b.perCard).replace('.', ',')} par carte.`;
}

import { RARITY_KEYS, type Rarity } from './constants';
import type { EconomyConfig } from './economy';

/** Échanges carte contre carte (lot 6, §5.8). Réglages : clé `trades` d'`economy_config`. */
export type TradesConfig = EconomyConfig['trades'];

export interface TradeCopy {
  quantity: number;
  lockedQuantity: number;
  isBound: boolean;
  finish: string;
  forged: boolean;
  seasonId: number | null;
  eventId: number | null;
}

/**
 * Exemplaires d'une ligne qui peuvent partir dans un échange : les doublons libres. Jamais le
 * dernier exemplaire, ni un exemplaire verrouillé, ni une carte liée, Arène, forgée, de saison
 * ou d'événement (§17.4).
 */
export function tradeOfferCopies(c: TradeCopy): number {
  if (c.isBound || c.finish === 'arena' || c.forged || c.seasonId !== null || c.eventId !== null) {
    return 0;
  }
  return Math.max(0, c.quantity - 1 - c.lockedQuantity);
}

const rank = (r: Rarity) => RARITY_KEYS.indexOf(r);

/**
 * Problèmes d'une proposition (vide = valable) : nombre de cartes par côté, et écart entre
 * la rareté la plus haute de chaque côté (un Hall of Fame contre un Starter n'est pas un
 * échange, c'est un don déguisé : la porte du farm multi-comptes, §25.8).
 */
export function tradeIssues(
  cfg: TradesConfig,
  give: readonly Rarity[],
  take: readonly Rarity[],
): string[] {
  const issues: string[] = [];
  if (!give.length || !take.length) issues.push('Il faut au moins une carte de chaque côté.');
  if (give.length > cfg.maxCardsPerSide || take.length > cfg.maxCardsPerSide) {
    issues.push(`${cfg.maxCardsPerSide} cartes au plus de chaque côté.`);
  }
  if (give.length && take.length) {
    const gap = Math.abs(Math.max(...give.map(rank)) - Math.max(...take.map(rank)));
    if (gap > cfg.maxRarityGap) {
      issues.push(
        cfg.maxRarityGap === 0
          ? 'Les deux côtés doivent avoir la même rareté la plus haute.'
          : `Les raretés les plus hautes des deux côtés doivent être à ${cfg.maxRarityGap} cran au plus l’une de l’autre.`,
      );
    }
  }
  return issues;
}

/**
 * Confirmation renforcée avant d'accepter (anti-fraude, 04/12) : le joueur qui accepte cède
 * une carte de rareté `confirmFromRarity` ou plus. Il retape alors le pseudo de l'autre joueur,
 * après un court délai, pour qu'un clic réflexe ou une page piégée ne vide pas son classeur.
 */
export function tradeNeedsConfirm(cfg: TradesConfig, given: readonly Rarity[]): boolean {
  if (cfg.confirmFromRarity === null) return false;
  const min = rank(cfg.confirmFromRarity);
  return given.some((r) => rank(r) >= min);
}

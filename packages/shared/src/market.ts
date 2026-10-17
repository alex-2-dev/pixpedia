import type { Rarity } from './constants';
import type { EconomyConfig } from './economy';

/** Marché en coins (§17.5). Réglages : clé `market` d'`economy_config`. */
export type MarketConfig = EconomyConfig['market'];

/** Taxe d'une vente (arrondie au supérieur, 1 coin au moins si la taxe n'est pas nulle). */
export function marketFee(cfg: MarketConfig, price: number): number {
  if (cfg.feePercent <= 0) return 0;
  return Math.max(1, Math.ceil((price * cfg.feePercent) / 100));
}

/** Ce que touche le vendeur. */
export const sellerGets = (cfg: MarketConfig, price: number) => price - marketFee(cfg, price);

/** Problème du prix demandé (`null` = valable) : entier, entre le plancher de la rareté et le plafond. */
export function priceIssue(cfg: MarketConfig, rarity: Rarity, price: number): string | null {
  if (!Number.isInteger(price) || price < 1) return 'Le prix doit être un nombre entier de coins.';
  if (price < cfg.minPrice[rarity])
    return `Prix minimum pour cette rareté : ${cfg.minPrice[rarity]} coins.`;
  if (price > cfg.maxPrice) return `Prix maximum : ${cfg.maxPrice} coins.`;
  return null;
}

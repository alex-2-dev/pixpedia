import { ECONOMY_DEFAULTS } from './economy';
import { z } from 'zod';
import { RARITY_KEYS, rarityRank, type Rarity } from './constants';

/** Cartes par pack (spec §5.4). */
export const PACK_SIZE = 5;

/** Probabilités d'un emplacement, en pourcentage par rareté (total = 100). */
export type SlotOdds = Partial<Record<Rarity, number>>;

/**
 * Taux de drop du pack standard (spec §5.4, raretés Pixpedia).
 * Stockés en base dans `pack_types.odds` : ces valeurs ne sont que celles de départ.
 */
/**
 * Taux par emplacement de la phase 2. Remplacés en jeu par les taux par carte
 * (`CLASSIC_PACK_ODDS`, lot 1) ; gardés comme valeurs de test.
 */
export const DEFAULT_PACK_ODDS: SlotOdds[] = [
  { starter: 75, bonus: 22, combo: 3 },
  { starter: 75, bonus: 22, combo: 3 },
  { starter: 75, bonus: 22, combo: 3 },
  { bonus: 70, combo: 24, boss: 5, final: 1 },
  { combo: 70, boss: 22, final: 7, hof: 1 },
];

/** Garantie : après 10 packs sans Boss ou mieux, le dernier emplacement est Boss au minimum. */
export const PITY_THRESHOLD = 10;
export const PITY_MIN_RARITY: Rarity = 'boss';

/** Précision du tirage : les pourcentages sont convertis en dix-millièmes. */
const SCALE = 10_000;
/** Plus petit taux tirable : un dix-millième (0,01 %). */
export const MIN_SLOT_ODDS = 100 / SCALE;

const slotOddsSchema = z
  .partialRecord(z.enum(RARITY_KEYS), z.number().min(0).max(100))
  .refine((o) => Math.abs(Object.values(o).reduce((a, b) => a + (b ?? 0), 0) - 100) < 1e-9, {
    message: 'Le total des probabilités d’un emplacement doit faire 100 %',
  })
  // Audit A3 : un taux affiché non nul doit pouvoir sortir (sinon il serait arrondi à 0).
  .refine((o) => Object.values(o).every((v) => !v || v >= MIN_SLOT_ODDS - 1e-12), {
    message: 'Un taux non nul doit valoir au moins 0,01 %',
  });

export const packOddsSchema = z.array(slotOddsSchema).length(PACK_SIZE);

/**
 * Poids entiers d'un emplacement (dix-millièmes), qui font TOUJOURS 10 000 (audit A3) :
 * arrondi par défaut, puis les dix-millièmes manquants vont aux plus grands restes (à égalité,
 * à la rareté la plus commune). Avant, chaque taux était arrondi seul et l'écart à 10 000
 * revenait à la plus haute rareté.
 */
export function slotWeights(odds: SlotOdds): Partial<Record<Rarity, number>> {
  const total = RARITY_KEYS.reduce((a, r) => a + Math.max(0, odds[r] ?? 0), 0);
  if (total <= 0) return {};
  const parts = RARITY_KEYS.filter((r) => (odds[r] ?? 0) > 0).map((r, i) => {
    const exact = ((odds[r] ?? 0) / total) * SCALE;
    return { r, i, floor: Math.floor(exact + 1e-9), rest: exact - Math.floor(exact + 1e-9) };
  });
  let missing = SCALE - parts.reduce((a, p) => a + p.floor, 0);
  const order = [...parts].sort((a, b) =>
    Math.abs(b.rest - a.rest) > 1e-9 ? b.rest - a.rest : a.i - b.i,
  );
  for (const p of order) {
    if (missing <= 0) break;
    p.floor += 1;
    missing -= 1;
  }
  return Object.fromEntries(parts.filter((p) => p.floor > 0).map((p) => [p.r, p.floor]));
}

/**
 * Tire une rareté pour un emplacement. `randomInt(max)` doit renvoyer un entier dans [0, max)
 * (côté serveur : `crypto.randomInt`, jamais `Math.random`, spec §8.4).
 */
export function rollRarity(odds: SlotOdds, randomInt: (max: number) => number): Rarity {
  const roll = randomInt(SCALE);
  const weights = slotWeights(odds);
  let acc = 0;
  let last: Rarity = 'starter';
  for (const rarity of RARITY_KEYS) {
    const weight = weights[rarity] ?? 0;
    if (weight <= 0) continue;
    acc += weight;
    last = rarity;
    if (roll < acc) return rarity;
  }
  // Inatteignable : les poids font 10 000.
  return last;
}

/** Applique la garantie (pity) à la rareté tirée pour le dernier emplacement. */
export function applyPity(rarity: Rarity, pityCounter: number): Rarity {
  if (pityCounter < PITY_THRESHOLD) return rarity;
  return rarityRank(rarity) >= rarityRank(PITY_MIN_RARITY) ? rarity : PITY_MIN_RARITY;
}

/** Rareté inférieure, quand le pool d'une rareté est vide (spec §8.3 c). `null` sous Starter. */
export function lowerRarity(rarity: Rarity): Rarity | null {
  const rank = rarityRank(rarity);
  return rank > 0 ? (RARITY_KEYS[rank - 1] as Rarity) : null;
}

/** Ce pack compte-t-il pour remettre la garantie à zéro (une carte Boss ou mieux) ? */
export function resetsPity(rarities: readonly Rarity[]): boolean {
  return rarities.some((r) => rarityRank(r) >= rarityRank(PITY_MIN_RARITY));
}

/** Les 5 emplacements d'un pack avec les mêmes taux par carte. */
export function perCardSlots(odds: Partial<Record<Rarity, number>>): SlotOdds[] {
  return Array.from({ length: PACK_SIZE }, () => ({ ...odds }));
}

/** Pack de base (spec §5.4 v1.10, §26.5) : taux par carte de `classicPack.odds`. */
export const CLASSIC_PACK_ODDS: SlotOdds[] = perCardSlots(ECONOMY_DEFAULTS['classicPack.odds']);

/** Taux communs aux 5 cartes, ou `null` si les emplacements diffèrent (affichage). */
export function sharedSlotOdds(odds: readonly SlotOdds[]): SlotOdds | null {
  const key = (o: SlotOdds) => JSON.stringify(RARITY_KEYS.map((r) => o[r] ?? 0));
  return odds.length && odds.every((o) => key(o) === key(odds[0]!)) ? odds[0]! : null;
}

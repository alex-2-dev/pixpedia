/**
 * Taux de drop attendus (audit `pnpm audit:drops`) : ce que le tirage du serveur DOIT donner,
 * calculé exactement à partir des mêmes règles (pas de simulation). Fonctions pures.
 */
import { RARITY_KEYS, rarityRank, type Rarity } from './constants';
import { PACK_SIZE, PITY_MIN_RARITY, PITY_THRESHOLD, slotWeights, type SlotOdds } from './packs';
import { rarityFallbackOrder } from './progression';

export type RarityDist = Record<Rarity, number>;

export const zeroDist = (): RarityDist =>
  Object.fromEntries(RARITY_KEYS.map((r) => [r, 0])) as RarityDist;

export const addDist = (a: RarityDist, b: RarityDist, k = 1): RarityDist =>
  Object.fromEntries(RARITY_KEYS.map((r) => [r, a[r] + k * b[r]])) as RarityDist;

/** Précision de `rollRarity` (dix-millièmes), reproduite ici à l'identique. */
const SCALE = 10_000;

/**
 * Loi exacte d'un emplacement telle que `rollRarity` la tire : les poids entiers de
 * `slotWeights` (dix-millièmes, toujours 10 000 au total).
 */
export function slotDistribution(odds: SlotOdds): RarityDist {
  const dist = zeroDist();
  const weights = slotWeights(odds);
  for (const r of RARITY_KEYS) dist[r] = (weights[r] ?? 0) / SCALE;
  return dist;
}

/** Écart entre les taux affichés et la loi réellement tirée (arrondi, poids nuls). */
export function oddsRoundingIssues(
  odds: SlotOdds,
): { rarity: Rarity; shown: number; drawn: number }[] {
  const dist = slotDistribution(odds);
  return RARITY_KEYS.flatMap((r) => {
    const shown = (odds[r] ?? 0) / 100;
    // Un écart de moins d'un dix-millième est la précision du tirage ; au-delà, ou un taux
    // affiché qui ne sort jamais, c'est un défaut.
    const off = Math.abs(shown - dist[r]) >= 1 / SCALE - 1e-12 || (shown > 0 && dist[r] === 0);
    return off ? [{ rarity: r, shown, drawn: dist[r] }] : [];
  });
}

/** Garantie (pity) : les raretés sous Boss deviennent Boss sur l'emplacement 5. */
export function withPity(dist: RarityDist): RarityDist {
  const out = zeroDist();
  for (const r of RARITY_KEYS) {
    const target = rarityRank(r) >= rarityRank(PITY_MIN_RARITY) ? r : PITY_MIN_RARITY;
    out[target] += dist[r];
  }
  return out;
}

/**
 * Repli quand le pool d'une rareté est vide (`rarityFallbackOrder` : en dessous, puis
 * au-dessus). `available(r)` dit si la rareté a des cartes.
 */
export function withFallback(dist: RarityDist, available: (r: Rarity) => boolean): RarityDist {
  const out = zeroDist();
  for (const r of RARITY_KEYS) {
    if (!dist[r]) continue;
    const target = rarityFallbackOrder(r).find(available);
    if (target) out[target] += dist[r];
  }
  return out;
}

/** Probabilité qu'un emplacement donne Boss ou mieux. */
export const bossPlus = (dist: RarityDist) =>
  RARITY_KEYS.filter((r) => rarityRank(r) >= rarityRank('boss')).reduce((a, r) => a + dist[r], 0);

/**
 * Pack classique ou de set (`openPack`) : nombre attendu de cartes par rareté, sachant le
 * compteur de garantie AVANT l'ouverture. Les 5 emplacements sont indépendants, la garantie
 * ne touche que le 5e (`applyPity`), puis le repli si une rareté manque au pool.
 */
export function classicPackExpectation(
  slots: readonly SlotOdds[],
  pityCounter: number,
  available: (r: Rarity) => boolean = () => true,
): { expected: RarityDist; pBossPlus: number } {
  let expected = zeroDist();
  let pNone = 1;
  for (let s = 0; s < PACK_SIZE; s++) {
    let d = slotDistribution(slots[s]!);
    if (s === PACK_SIZE - 1 && pityCounter >= PITY_THRESHOLD) d = withPity(d);
    d = withFallback(d, available);
    expected = addDist(expected, d);
    pNone *= 1 - bossPlus(d);
  }
  return { expected, pBossPlus: 1 - pNone };
}

/**
 * Dernier emplacement des packs tirés par `drawStandardCards` : raretés >= `guaranteed`, en
 * proportion de leurs taux (renormalisées à 100 %). Utilisé par le serveur ET par l'audit.
 */
export function guaranteedLastSlot(odds: SlotOdds, guaranteed: Rarity): SlotOdds {
  const minRank = rarityRank(guaranteed);
  const high = RARITY_KEYS.filter((r) => rarityRank(r) >= minRank);
  const total = high.reduce((a, r) => a + (odds[r] ?? 0), 0) || 1;
  return Object.fromEntries(high.map((r) => [r, ((odds[r] ?? 0) / total) * 100])) as SlotOdds;
}

/**
 * Packs tirés par `drawStandardCards` (combat, collection, clan, parrainage) : `size`
 * emplacements aux mêmes taux, le dernier limité aux raretés >= `guaranteed`, en proportion.
 */
export function guaranteedPackExpectation(
  odds: SlotOdds,
  size: number,
  guaranteed: Rarity,
): RarityDist {
  const base = slotDistribution(odds);
  const last = slotDistribution(guaranteedLastSlot(odds, guaranteed));
  return addDist(addDist(zeroDist(), base, size - 1), last);
}

/**
 * Pack de saison (`openSeasonPack`) hors protection anti-doublon : 5 emplacements aux taux de
 * saison ; si la garantie Hall of Fame tombe, le 5e est un Hall of Fame (s'il en manque un).
 */
export function seasonPackExpectation(
  odds: SlotOdds,
  guarantee: boolean,
  missingHof: boolean,
): RarityDist {
  const base = slotDistribution(odds);
  let expected = addDist(zeroDist(), base, PACK_SIZE - 1);
  if (guarantee && missingHof) expected = addDist(expected, { ...zeroDist(), hof: 1 });
  else expected = addDist(expected, base);
  return expected;
}

/** Loi d'un emplacement en pourcentages (affichage), sans les raretés à 0. */
export function distToSlotOdds(dist: RarityDist): SlotOdds {
  return Object.fromEntries(
    RARITY_KEYS.filter((r) => dist[r] > 0).map((r) => [r, Math.round(dist[r] * 1e6) / 1e4]),
  ) as SlotOdds;
}

/**
 * Taux réellement tirés d'un pack de set (audit A3) : une rareté absente du set n'est jamais
 * tirée, sa part passe à la rareté de repli (`withFallback`). C'est ce que la fiche publie.
 */
export function effectiveSlotOdds(
  slots: readonly SlotOdds[],
  available: (r: Rarity) => boolean,
): SlotOdds[] {
  return slots.map((s) => distToSlotOdds(withFallback(slotDistribution(s), available)));
}

/**
 * Taux publiés des packs tirés par `drawStandardCards` (combat, collection, clan, parrainage) :
 * `size - 1` emplacements aux taux du pack, le dernier limité aux raretés >= `guaranteed`.
 */
export function guaranteedSlotOdds(odds: SlotOdds, size: number, guaranteed: Rarity): SlotOdds[] {
  const last = slotDistribution(guaranteedLastSlot(odds, guaranteed));
  const base = distToSlotOdds(slotDistribution(odds));
  return [...Array.from({ length: size - 1 }, () => ({ ...base })), distToSlotOdds(last)];
}

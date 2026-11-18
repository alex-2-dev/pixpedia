/**
 * Taux de drop attendus (audit `pnpm audit:drops`) : ce que le tirage du serveur DOIT donner,
 * calculé exactement à partir des mêmes règles (pas de simulation). Fonctions pures.
 */
import { RARITY_KEYS, rarityRank, type Rarity } from './constants';
import { PACK_SIZE, PITY_MIN_RARITY, PITY_THRESHOLD, type SlotOdds } from './packs';
import { rarityFallbackOrder } from './progression';

export type RarityDist = Record<Rarity, number>;

export const zeroDist = (): RarityDist =>
  Object.fromEntries(RARITY_KEYS.map((r) => [r, 0])) as RarityDist;

export const addDist = (a: RarityDist, b: RarityDist, k = 1): RarityDist =>
  Object.fromEntries(RARITY_KEYS.map((r) => [r, a[r] + k * b[r]])) as RarityDist;

/** Précision de `rollRarity` (dix-millièmes), reproduite ici à l'identique. */
const SCALE = 10_000;

/**
 * Loi exacte d'un emplacement telle que `rollRarity` la tire : poids arrondis au
 * dix-millième, et tout ce qui dépasse la somme des poids revient à la dernière rareté non
 * nulle (`return last`). Égale aux taux affichés seulement si les poids font 10 000.
 */
export function slotDistribution(odds: SlotOdds): RarityDist {
  const dist = zeroDist();
  let acc = 0;
  let last: Rarity = 'starter';
  for (const rarity of RARITY_KEYS) {
    const w = Math.round((odds[rarity] ?? 0) * (SCALE / 100));
    if (w <= 0) continue;
    // Bornes [acc, acc + w) dans [0, SCALE) : un poids qui déborde est tronqué.
    const start = Math.min(acc, SCALE);
    const end = Math.min(acc + w, SCALE);
    dist[rarity] += (end - start) / SCALE;
    acc += w;
    last = rarity;
  }
  if (acc < SCALE) dist[last] += (SCALE - acc) / SCALE;
  return dist;
}

/** Écart entre les taux affichés et la loi réellement tirée (arrondi, poids nuls). */
export function oddsRoundingIssues(
  odds: SlotOdds,
): { rarity: Rarity; shown: number; drawn: number }[] {
  const dist = slotDistribution(odds);
  return RARITY_KEYS.flatMap((r) => {
    const shown = (odds[r] ?? 0) / 100;
    return Math.abs(shown - dist[r]) > 1e-12 ? [{ rarity: r, shown, drawn: dist[r] }] : [];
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
 * Packs tirés par `drawStandardCards` (combat, collection, clan, parrainage) : `size`
 * emplacements aux mêmes taux, le dernier limité aux raretés >= `guaranteed`, en proportion.
 */
export function guaranteedPackExpectation(
  odds: SlotOdds,
  size: number,
  guaranteed: Rarity,
): RarityDist {
  const base = slotDistribution(odds);
  const minRank = rarityRank(guaranteed);
  const high = RARITY_KEYS.filter((r) => rarityRank(r) >= minRank);
  const total = high.reduce((a, r) => a + (odds[r] ?? 0), 0) || 1;
  const last = slotDistribution(
    Object.fromEntries(high.map((r) => [r, ((odds[r] ?? 0) / total) * 100])) as SlotOdds,
  );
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

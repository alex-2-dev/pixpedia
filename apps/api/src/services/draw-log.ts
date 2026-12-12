import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { packDrawLog, type Db } from '@pixpedia/db';
import {
  RARITY_KEYS,
  guaranteedPackExpectation,
  guaranteedSlotOdds,
  type Rarity,
  type RarityDist,
  type SlotOdds,
} from '@pixpedia/shared';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Catégories du journal (mêmes noms que l'audit `pnpm audit:drops`). */
export type DrawCategory =
  | 'classique'
  | 'boutique'
  | 'saison'
  | 'combat'
  | 'collection'
  | 'clan'
  | 'parrainage'
  | 'événement'
  | 'abonné';

/** Empreinte des taux publiés d'un type de pack : change dès qu'un taux change. */
export function oddsVersion(published: unknown): string {
  return createHash('sha256').update(JSON.stringify(published)).digest('hex').slice(0, 16);
}

const round = (d: RarityDist) =>
  Object.fromEntries(RARITY_KEYS.map((r) => [r, Math.round(d[r] * 1e9) / 1e9]));

export interface DrawLogEntry {
  openingId: number;
  userId: number;
  packTypeId: number;
  category: DrawCategory;
  /** Taux appliqués à chaque emplacement (après garantie et repli). */
  odds: SlotOdds[];
  /** Taux publiés du type de pack (pour la version). */
  published: unknown;
  pool: Partial<Record<Rarity, number>> | null;
  /** Raretés tirées, dans l'ordre des emplacements. */
  result: Rarity[];
  expected: RarityDist;
  pityBefore?: number | null;
  pityAfter?: number | null;
  rule?: string | null;
  now: Date;
}

/**
 * Journal du tirage (audit A3), dans la transaction de l'ouverture : si l'écriture échoue,
 * l'ouverture est annulée. Aucun pack ne sort sans sa ligne.
 */
export async function logDraw(tx: Tx, e: DrawLogEntry): Promise<void> {
  await tx.insert(packDrawLog).values({
    openingId: e.openingId,
    userId: e.userId,
    packTypeId: e.packTypeId,
    category: e.category,
    odds: e.odds,
    oddsVersion: oddsVersion(e.published),
    pool: e.pool,
    result: e.result,
    expected: round(e.expected),
    pityBefore: e.pityBefore ?? null,
    pityAfter: e.pityAfter ?? null,
    rule: e.rule ?? null,
    createdAt: e.now,
  });
}

/** Cartes du pool du pack standard par rareté (pool de `drawStandardCards`). */
export async function standardPool(tx: Tx): Promise<Partial<Record<Rarity, number>>> {
  const { rows } = await tx.execute<{ rarity: Rarity; n: number }>(sql`
    select d.rarity, d.n from draw_pool_counts d
    join pack_types t on t.id = d.pack_type_id and t.code = 'standard'
  `);
  return Object.fromEntries(rows.map((r) => [r.rarity, r.n]));
}

/** Journal d'un pack tiré par `drawStandardCards` (combat, collection, clan, parrainage). */
export async function logStandardDraw(
  tx: Tx,
  e: Omit<DrawLogEntry, 'odds' | 'expected' | 'pool' | 'published'> & {
    odds: SlotOdds;
    size: number;
    guaranteed: Rarity;
  },
): Promise<void> {
  await logDraw(tx, {
    ...e,
    odds: guaranteedSlotOdds(e.odds, e.size, e.guaranteed),
    published: { odds: e.odds, size: e.size, guaranteed: e.guaranteed },
    pool: await standardPool(tx),
    expected: guaranteedPackExpectation(e.odds, e.size, e.guaranteed),
  });
}

import { desc, eq, sql } from 'drizzle-orm';
import { ensurePackTypes } from './pool';
import { economyConfig, seasonCards, seasons, series, type Db } from '@pixpedia/db';
import {
  ECONOMY_DEFAULTS,
  addParisDays,
  generateBestOfSet,
  isEconomyKey,
  parseEconomyValue,
  type BestOfRules,
  type SetCandidate,
  type SetEntry,
} from '@pixpedia/shared';

/**
 * Création d'une saison en ligne de commande, en attendant le planificateur du back-office
 * (lot 3c) : dates, set généré (§26.3), réglages propres à la saison (`economy_config`).
 */

/** Candidats d'un set : jeux connus et tirables de la série en cours, hors DLC et éditions. */
export async function loadSetCandidates(db: Db): Promise<SetCandidate[]> {
  const [latest] = await db.select().from(series).orderBy(desc(series.id)).limit(1);
  if (!latest) throw new Error('Aucune série : lancer « series » d’abord.');
  const { rows } = await db.execute<{
    card_id: number;
    year: number;
    score: number;
    franchise_id: number | null;
  }>(sql`
    select c.id as card_id, extract(year from g.first_release_date)::int as year, c.score_at_print as score,
      (select min(gf.franchise_id) from game_franchises gf where gf.game_id = g.id) as franchise_id
    from cards c join games g on g.id = c.game_id
    where c.series_id = ${latest.id} and g.status = 'eligible' and g.is_known and g.is_drawable
      and g.edition_parent_id is null and coalesce(g.game_type, 0) not in (1, 2, 4)
  `);
  return rows.map((r) => ({
    cardId: r.card_id,
    year: r.year,
    score: r.score,
    franchiseId: r.franchise_id,
  }));
}

export interface CreateSeasonInput {
  code: string;
  number: number;
  name: string;
  themeSlug: string;
  startsAt: Date;
  /** `null` : saison sans date de fin (fixée plus tard par `endSeason`). */
  playDays: number | null;
  transitionDays: number;
  rules: BestOfRules;
  /** Réglages propres à la saison (ex. S0 accélérée), validés clé par clé. */
  economy?: Record<string, unknown>;
}

export async function createSeason(
  db: Db,
  input: CreateSeasonInput,
  opts: { dryRun: boolean; log: (m: string) => void },
): Promise<SetEntry[]> {
  const economy = Object.entries(input.economy ?? {}).map(([key, value]) => {
    if (!isEconomyKey(key)) throw new Error(`Réglage inconnu : ${key}`);
    const parsed = parseEconomyValue(key, value);
    if (!parsed.ok) throw new Error(`${key} : ${parsed.error}`);
    return { key, value: parsed.value };
  });
  const distribution =
    (input.economy?.[
      'seasonSet.distribution'
    ] as (typeof ECONOMY_DEFAULTS)['seasonSet.distribution']) ??
    ECONOMY_DEFAULTS['seasonSet.distribution'];
  const set = generateBestOfSet(await loadSetCandidates(db), input.rules, distribution);
  // En jours de calendrier de Paris : une saison qui traverse un changement d'heure finit
  // toujours à la même heure qu'elle a commencé.
  const playEndsAt = input.playDays === null ? null : addParisDays(input.startsAt, input.playDays);
  const endsAt = playEndsAt ? addParisDays(playEndsAt, input.transitionDays) : null;
  opts.log(
    `Saison ${input.code} « ${input.name} » : du ${input.startsAt.toISOString()} ${endsAt ? `au ${endsAt.toISOString()} (${input.playDays} jours de jeu)` : 'sans date de fin'}, set de ${set.length} cartes, ${economy.length} réglages propres.`,
  );
  if (opts.dryRun) return set;

  await db.transaction(async (tx) => {
    await ensurePackTypes(tx);
    const [season] = await tx
      .insert(seasons)
      .values({
        code: input.code,
        number: input.number,
        name: input.name,
        themeSlug: input.themeSlug,
        themeRules: input.rules,
        startsAt: input.startsAt,
        playEndsAt,
        endsAt,
        status: 'scheduled',
      })
      .returning();
    const idx = new Map<string, number>();
    await tx.insert(seasonCards).values(
      set.map((e) => {
        const n = (idx.get(e.rarity) ?? 0) + 1;
        idx.set(e.rarity, n);
        return {
          seasonId: season!.id,
          cardId: e.cardId,
          number: e.number,
          rarity: e.rarity,
          drawIdx: n,
        };
      }),
    );
    if (economy.length) {
      await tx
        .insert(economyConfig)
        .values(economy.map((e) => ({ seasonId: season!.id, key: e.key, value: e.value })));
    }
  });
  return set;
}

export async function listSeasons(db: Db) {
  return db
    .select({
      id: seasons.id,
      code: seasons.code,
      name: seasons.name,
      status: seasons.status,
      startsAt: seasons.startsAt,
      playEndsAt: seasons.playEndsAt,
      endsAt: seasons.endsAt,
      cards: sql<number>`(select count(*)::int from season_cards sc where sc.season_id = ${seasons.id})`,
    })
    .from(seasons)
    .orderBy(seasons.startsAt);
}

export async function deleteDraftSeason(db: Db, code: string): Promise<void> {
  const [season] = await db.select().from(seasons).where(eq(seasons.code, code));
  if (!season) throw new Error(`Saison inconnue : ${code}`);
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from user_seasons where season_id = ${season.id}`,
  );
  if (rows[0]!.n > 0) throw new Error(`La saison ${code} a déjà des joueurs : jamais supprimée.`);
  await db.transaction(async (tx) => {
    await tx.delete(economyConfig).where(eq(economyConfig.seasonId, season.id));
    await tx.delete(seasons).where(eq(seasons.id, season.id));
  });
}

/**
 * Fixe la fin d'une saison lancée sans date de fin : fin des packs de saison à `playEndsAt`
 * (heure de Paris), puis `transitionDays` jours de transition.
 */
export async function endSeason(
  db: Db,
  code: string,
  playEndsAt: Date,
  transitionDays: number,
): Promise<{ playEndsAt: Date; endsAt: Date }> {
  const [season] = await db.select().from(seasons).where(eq(seasons.code, code));
  if (!season) throw new Error(`Saison inconnue : ${code}`);
  if (playEndsAt <= season.startsAt) throw new Error('La fin doit venir après le début.');
  const endsAt = addParisDays(playEndsAt, transitionDays);
  await db.update(seasons).set({ playEndsAt, endsAt }).where(eq(seasons.id, season.id));
  return { playEndsAt, endsAt };
}

import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  cardsForGames,
  economyConfig,
  loadFactionCandidates,
  loadSetCandidates,
  moderationLog,
  seasonAnnouncements,
  seasonApprovals,
  seasonCards,
  seasonFactions,
  seasonFronts,
  seasons,
  uiThemes,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  ANNOUNCEMENT_KINDS,
  ANNOUNCEMENT_OFFSETS,
  CHECK_LABELS,
  ECONOMY_KEYS,
  MISSIONS_BY_CODE,
  RARITY_KEYS,
  SIM_PROFILES,
  addParisDays,
  generateBestOfSet,
  generateFactionSet,
  isEconomyKey,
  isSeasonLocked,
  parseEconomyValue,
  resolveEconomy,
  setDistributionIssues,
  simulateProfile,
  simulationCheck,
  themeContrastIssues,
  timelineAlerts,
  timelineAlertText,
  type AnnouncementKind,
  type BestOfRules,
  type CheckResult,
  type EconomyConfig,
  type Rarity,
  type SeasonCardLine,
  type SeasonExport,
  type SeasonStatus,
  type SimulationResult,
  type ThemeVars,
} from '@pixpedia/shared';
import { ApiError } from '../errors';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;
type SeasonRow = typeof seasons.$inferSelect;

/**
 * Planificateur de saisons (spec §26.3 quinquies) : frise, éditeur, liste de contrôle, set,
 * simulation, validation par 2 admins, export et import JSON. Une saison lancée a son set et
 * ses taux verrouillés ; ses textes et visuels restent corrigeables, avec une ligne au journal.
 */

export async function findSeason(db: Exec, code: string): Promise<SeasonRow> {
  const [s] = await db.select().from(seasons).where(eq(seasons.code, code));
  if (!s) throw new ApiError(404, 'season_not_found');
  return s;
}

function assertEditable(s: SeasonRow): void {
  if (isSeasonLocked(s.status as SeasonStatus)) throw new ApiError(409, 'season_locked');
}

/**
 * Tout changement du contenu d'une saison prête ou programmée la ramène en brouillon : la
 * liste de contrôle et les 2 validations sont à refaire.
 */
export async function markChanged(
  tx: Tx,
  s: SeasonRow,
  opts: { economy?: boolean } = {},
): Promise<void> {
  await tx.delete(seasonApprovals).where(eq(seasonApprovals.seasonId, s.id));
  const set = {
    ...(s.status === 'ready' || s.status === 'scheduled' ? { status: 'draft' } : {}),
    ...(opts.economy ? { economyChangedAt: new Date() } : {}),
  };
  if (Object.keys(set).length) await tx.update(seasons).set(set).where(eq(seasons.id, s.id));
}

export async function logSeason(
  tx: Exec,
  adminId: number,
  code: string,
  what: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  await tx
    .insert(moderationLog)
    .values({ adminId, action: 'season', details: { code, what, ...details } });
}

// ---------------------------------------------------------------------------------------------
// Frise.

export async function seasonTimeline(db: Db, settings: Settings, now: Date) {
  const rows = await db
    .select({
      id: seasons.id,
      code: seasons.code,
      number: seasons.number,
      name: seasons.name,
      status: seasons.status,
      themeSlug: seasons.themeSlug,
      startsAt: seasons.startsAt,
      playEndsAt: seasons.playEndsAt,
      endsAt: seasons.endsAt,
      requiresBetaReset: seasons.requiresBetaReset,
      betaResetAt: seasons.betaResetAt,
      extendedDays: seasons.extendedDays,
      cards: sql<number>`(select count(*)::int from season_cards sc where sc.season_id = ${seasons.id})`,
      approvals: sql<number>`(select count(*)::int from season_approvals a where a.season_id = ${seasons.id})`,
    })
    .from(seasons)
    .orderBy(asc(seasons.startsAt));
  const alerts = timelineAlerts(
    rows.map((r) => ({
      code: r.code,
      status: r.status as SeasonStatus,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
    })),
    now,
  );
  const withChecks = await Promise.all(
    rows.map(async (r) => {
      const checks = await seasonChecklist(db, settings, r.code);
      return { ...r, checksOk: checks.filter((c) => c.ok).length, checksTotal: checks.length };
    }),
  );
  return {
    seasons: withChecks,
    alerts: alerts.map((a) => ({ ...a, text: timelineAlertText(a) })),
  };
}

// ---------------------------------------------------------------------------------------------
// Création, import et export.

export interface NewSeason {
  code: string;
  number: number;
  name: string;
  startsAt: Date;
  playDays: number | null;
  transitionDays: number;
  copyFrom?: string;
}

function seasonDates(startsAt: Date, playDays: number | null, transitionDays: number) {
  const playEndsAt = playDays === null ? null : addParisDays(startsAt, playDays);
  const endsAt = playEndsAt ? addParisDays(playEndsAt, transitionDays) : null;
  return { playEndsAt, endsAt };
}

/**
 * Nouvelle saison en brouillon. Réglages, thème, carte de saison, factions et annonces copiés de
 * `copyFrom` (par défaut la dernière saison), set compris si on le demande via `generateSet`.
 */
export async function createDraftSeason(
  db: Db,
  input: NewSeason,
  adminId: number,
): Promise<SeasonRow> {
  return db.transaction(async (tx) => {
    const [taken] = await tx.select().from(seasons).where(eq(seasons.code, input.code));
    if (taken) throw new ApiError(409, 'season_code_taken');
    const [from] = input.copyFrom
      ? await tx.select().from(seasons).where(eq(seasons.code, input.copyFrom))
      : await tx.select().from(seasons).orderBy(desc(seasons.number)).limit(1);
    if (input.copyFrom && !from) throw new ApiError(404, 'season_not_found');
    const [s] = await tx
      .insert(seasons)
      .values({
        code: input.code,
        number: input.number,
        name: input.name,
        themeSlug: from?.themeSlug ?? 'press-start',
        themeRules: from?.themeRules ?? {},
        startsAt: input.startsAt,
        ...seasonDates(input.startsAt, input.playDays, input.transitionDays),
        status: 'draft',
        cardDesign: from?.cardDesign ?? null,
      })
      .returning();
    if (from) {
      // Économie copiée de la saison précédente (§26.3 quinquies), modifiable ensuite.
      await tx.execute(sql`
        insert into economy_config (season_id, key, value, updated_by)
        select ${s!.id}, key, value, ${adminId} from economy_config where season_id = ${from.id}
      `);
      await tx.execute(sql`
        insert into season_factions (season_id, slug, name, color, emblem)
        select ${s!.id}, slug, name, color, emblem from season_factions where season_id = ${from.id}
      `);
    }
    await logSeason(tx, adminId, input.code, 'create', { copyFrom: from?.code ?? null });
    return s!;
  });
}

export async function exportSeason(db: Db, code: string): Promise<SeasonExport> {
  const s = await findSeason(db, code);
  const set = await db.execute<{ game_id: number; number: number; rarity: Rarity }>(sql`
    select c.game_id, sc.number, sc.rarity from season_cards sc join cards c on c.id = sc.card_id
    where sc.season_id = ${s.id} order by sc.number
  `);
  const eco = await db
    .select({ key: economyConfig.key, value: economyConfig.value })
    .from(economyConfig)
    .where(eq(economyConfig.seasonId, s.id));
  const [theme] = await db.select().from(uiThemes).where(eq(uiThemes.slug, s.themeSlug));
  const factions = await db.select().from(seasonFactions).where(eq(seasonFactions.seasonId, s.id));
  const fronts = await db.select().from(seasonFronts).where(eq(seasonFronts.seasonId, s.id));
  const ann = await db
    .select()
    .from(seasonAnnouncements)
    .where(eq(seasonAnnouncements.seasonId, s.id));
  const days = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);
  return {
    version: 1,
    code: s.code,
    number: s.number,
    name: s.name,
    description: s.description,
    teaser: s.teaser,
    startsAt: s.startsAt.toISOString(),
    playDays: s.playEndsAt ? days(s.startsAt, s.playEndsAt) : null,
    transitionDays: s.playEndsAt && s.endsAt ? days(s.playEndsAt, s.endsAt) : 7,
    requiresBetaReset: s.requiresBetaReset,
    rules: s.themeRules as Record<string, unknown>,
    economy: Object.fromEntries(eco.map((e) => [e.key, e.value])),
    set: set.rows.map((r) => ({ gameId: r.game_id, number: r.number, rarity: r.rarity })),
    cardDesign: (s.cardDesign as SeasonExport['cardDesign']) ?? null,
    theme: theme ? { slug: theme.slug, name: theme.name, vars: theme.vars as ThemeVars } : null,
    factions: factions.map((f) => ({
      slug: f.slug,
      name: f.name,
      color: f.color,
      emblem: f.emblem,
    })),
    fronts: fronts.map((f) => ({ week: f.week, faction: f.factionSlug })),
    announcements: ann.map((a) => ({
      kind: a.kind as AnnouncementKind,
      title: a.title,
      body: a.body,
    })),
  };
}

/**
 * Importe une saison exportée, en brouillon (jamais prête d'office : la liste de contrôle et les
 * 2 validations sont à refaire). Le set est retrouvé par id IGDB dans la série en cours.
 */
export async function importSeason(
  db: Db,
  data: SeasonExport,
  adminId: number,
): Promise<{ season: SeasonRow; missing: number[] }> {
  const economy = Object.entries(data.economy).map(([key, value]) => {
    if (!isEconomyKey(key)) throw new ApiError(400, 'unknown_economy_key', { key });
    const parsed = parseEconomyValue(key, value);
    if (!parsed.ok) throw new ApiError(400, 'invalid_economy_value', { key, error: parsed.error });
    return { key, value: parsed.value };
  });
  if (data.theme) {
    const issues = themeContrastIssues(data.theme.vars);
    if (issues.length) throw new ApiError(400, 'theme_contrast', { issues });
  }
  return db.transaction(async (tx) => {
    const [taken] = await tx.select().from(seasons).where(eq(seasons.code, data.code));
    if (taken) throw new ApiError(409, 'season_code_taken');
    const startsAt = new Date(data.startsAt);
    const [s] = await tx
      .insert(seasons)
      .values({
        code: data.code,
        number: data.number,
        name: data.name,
        description: data.description,
        teaser: data.teaser,
        themeSlug: data.theme?.slug ?? 'press-start',
        themeRules: data.rules,
        startsAt,
        ...seasonDates(startsAt, data.playDays, data.transitionDays),
        status: 'draft',
        cardDesign: data.cardDesign,
        requiresBetaReset: data.requiresBetaReset,
      })
      .returning();
    const cardIds = await cardsForGames(
      tx,
      data.set.map((e) => e.gameId),
    );
    const missing = data.set.filter((e) => !cardIds.has(e.gameId)).map((e) => e.gameId);
    await writeSet(
      tx,
      s!.id,
      data.set.flatMap((e) =>
        cardIds.has(e.gameId)
          ? [{ cardId: cardIds.get(e.gameId)!, rarity: e.rarity, faction: null }]
          : [],
      ),
    );
    if (economy.length) {
      await tx
        .insert(economyConfig)
        .values(
          economy.map((e) => ({ seasonId: s!.id, key: e.key, value: e.value, updatedBy: adminId })),
        );
    }
    if (data.theme) {
      await tx
        .insert(uiThemes)
        .values({
          slug: data.theme.slug,
          name: data.theme.name,
          seasonId: s!.id,
          vars: data.theme.vars,
        })
        .onConflictDoNothing({ target: uiThemes.slug });
    }
    if (data.factions.length) {
      await tx.insert(seasonFactions).values(data.factions.map((f) => ({ seasonId: s!.id, ...f })));
    }
    if (data.fronts.length) {
      await tx
        .insert(seasonFronts)
        .values(
          data.fronts.map((f) => ({ seasonId: s!.id, week: f.week, factionSlug: f.faction })),
        );
    }
    for (const a of data.announcements) {
      await tx.insert(seasonAnnouncements).values({
        seasonId: s!.id,
        kind: a.kind,
        title: a.title,
        body: a.body,
        scheduledAt: defaultAnnouncementDate(s!, a.kind),
      });
    }
    await logSeason(tx, adminId, data.code, 'import', {
      cards: data.set.length,
      missing: missing.length,
    });
    return { season: s!, missing };
  });
}

export function defaultAnnouncementDate(s: SeasonRow, kind: AnnouncementKind): Date {
  const o = ANNOUNCEMENT_OFFSETS[kind];
  const base = o.from === 'start' ? s.startsAt : (s.playEndsAt ?? s.startsAt);
  return addParisDays(base, o.days);
}

// ---------------------------------------------------------------------------------------------
// Set.

/**
 * Réécrit le set d'une saison : numéros par rareté décroissante (HoF d'abord), puis dans l'ordre
 * donné ; index de tirage 1..n par rareté.
 */
export async function writeSet(
  tx: Tx,
  seasonId: number,
  entries: { cardId: number; rarity: Rarity; faction: string | null }[],
): Promise<void> {
  await tx.delete(seasonCards).where(eq(seasonCards.seasonId, seasonId));
  if (!entries.length) return;
  const order = [...RARITY_KEYS].reverse();
  const sorted = order.flatMap((r) => entries.filter((e) => e.rarity === r));
  const idx = new Map<string, number>();
  const rows = sorted.map((e, i) => {
    const n = (idx.get(e.rarity) ?? 0) + 1;
    idx.set(e.rarity, n);
    return {
      seasonId,
      cardId: e.cardId,
      number: i + 1,
      rarity: e.rarity,
      drawIdx: n,
      faction: e.faction,
    };
  });
  for (let i = 0; i < rows.length; i += 500)
    await tx.insert(seasonCards).values(rows.slice(i, i + 500));
}

export type SetGenerator =
  | { generator: 'best-of'; eras: BestOfRules['eras']; franchiseCap: number }
  | { generator: 'factions'; quotas: Record<string, number> }
  | { generator: 'copy'; from: string };

export async function generateSeasonSet(
  db: Db,
  settings: Settings,
  code: string,
  rules: SetGenerator,
  adminId: number,
): Promise<number> {
  const s = await findSeason(db, code);
  assertEditable(s);
  const eco = await settings.economy(s.id);
  const distribution = eco['seasonSet.distribution'];
  let entries: { cardId: number; rarity: Rarity; faction: string | null }[];
  if (rules.generator === 'best-of') {
    entries = generateBestOfSet(await loadSetCandidates(db), { ...rules }, distribution).map(
      (e) => ({
        cardId: e.cardId,
        rarity: e.rarity,
        faction: null,
      }),
    );
  } else if (rules.generator === 'factions') {
    entries = generateFactionSet(await loadFactionCandidates(db), rules.quotas, distribution).map(
      (e) => ({ cardId: e.cardId, rarity: e.rarity, faction: e.faction }),
    );
  } else {
    const from = await findSeason(db, rules.from);
    const rows = await db.select().from(seasonCards).where(eq(seasonCards.seasonId, from.id));
    entries = rows
      .sort((a, b) => a.number - b.number)
      .map((r) => ({ cardId: r.cardId, rarity: r.rarity as Rarity, faction: r.faction }));
  }
  await db.transaction(async (tx) => {
    await writeSet(tx, s.id, entries);
    await tx.update(seasons).set({ themeRules: rules }).where(eq(seasons.id, s.id));
    await markChanged(tx, s, { economy: true });
    await logSeason(tx, adminId, code, 'set_generate', {
      generator: rules.generator,
      cards: entries.length,
    });
  });
  return entries.length;
}

/** Ajoute, retire ou change la rareté d'une carte du set (édition à la main). */
export async function editSetCard(
  db: Db,
  code: string,
  cardId: number,
  change: { rarity: Rarity; faction?: string | null } | null,
  adminId: number,
): Promise<void> {
  const s = await findSeason(db, code);
  assertEditable(s);
  await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(seasonCards)
      .where(eq(seasonCards.seasonId, s.id))
      .orderBy(asc(seasonCards.number));
    const entries = rows
      .filter((r) => r.cardId !== cardId)
      .map((r) => ({ cardId: r.cardId, rarity: r.rarity as Rarity, faction: r.faction }));
    if (change) {
      const [card] = (
        await tx.execute<{ id: number }>(sql`select id from cards where id = ${cardId}`)
      ).rows;
      if (!card) throw new ApiError(404, 'card_not_found');
      const before = rows.find((r) => r.cardId === cardId);
      entries.push({
        cardId,
        rarity: change.rarity,
        faction: change.faction !== undefined ? change.faction : (before?.faction ?? null),
      });
    }
    await writeSet(tx, s.id, entries);
    await markChanged(tx, s, { economy: true });
    await logSeason(tx, adminId, code, change ? 'set_card' : 'set_remove', { cardId, ...change });
  });
}

/**
 * Import en masse des cartes d'un set (12/12, `content-cli season-cards`) : lignes déjà lues
 * par `parseSeasonCardsCsv` (shared). `add` complète le set (une carte déjà présente prend la
 * rareté et la faction du fichier), `replace` le remplace. Jeux sans carte dans la série en
 * cours et factions inconnues sont signalés, jamais devinés. Une seule transaction ; une saison
 * prête redevient un brouillon (validations à refaire).
 */
export async function importSetCards(
  db: Db,
  code: string,
  lines: SeasonCardLine[],
  o: { mode: 'add' | 'replace'; dryRun: boolean; adminId: number },
): Promise<{
  before: number;
  after: number;
  added: number;
  updated: number;
  missing: number[];
  badFaction: { gameId: number; faction: string }[];
  renamed: { gameId: number; file: string; catalogue: string }[];
}> {
  const s = await findSeason(db, code);
  assertEditable(s);
  return db.transaction(async (tx) => {
    const factions = new Set(
      (await tx.select().from(seasonFactions).where(eq(seasonFactions.seasonId, s.id))).map(
        (f) => f.slug,
      ),
    );
    const cardIds = await cardsForGames(
      tx,
      lines.map((l) => l.gameId),
    );
    const { rows: names } = lines.length
      ? await tx.execute<{ id: number; name: string }>(
          sql`select id, name from games where id = any(${sql.param(lines.map((l) => l.gameId))}::int[])`,
        )
      : { rows: [] };
    const nameOf = new Map(names.map((n) => [Number(n.id), n.name]));
    const missing = lines.filter((l) => !cardIds.has(l.gameId)).map((l) => l.gameId);
    const badFaction = lines
      .filter((l) => l.faction && !factions.has(l.faction))
      .map((l) => ({ gameId: l.gameId, faction: l.faction! }));
    const renamed = lines
      .filter(
        (l) =>
          l.name &&
          nameOf.has(l.gameId) &&
          nameOf.get(l.gameId)!.toLowerCase() !== l.name.toLowerCase(),
      )
      .map((l) => ({ gameId: l.gameId, file: l.name!, catalogue: nameOf.get(l.gameId)! }));
    const current = await tx
      .select()
      .from(seasonCards)
      .where(eq(seasonCards.seasonId, s.id))
      .orderBy(asc(seasonCards.number));
    const entries = new Map<number, { cardId: number; rarity: Rarity; faction: string | null }>(
      o.mode === 'replace'
        ? []
        : current.map((r) => [
            r.cardId,
            { cardId: r.cardId, rarity: r.rarity as Rarity, faction: r.faction },
          ]),
    );
    let added = 0;
    let updated = 0;
    const had = new Set(current.map((r) => r.cardId));
    for (const l of lines) {
      const cardId = cardIds.get(l.gameId);
      if (!cardId || (l.faction && !factions.has(l.faction))) continue;
      if (had.has(cardId)) updated++;
      else added++;
      entries.set(cardId, { cardId, rarity: l.rarity, faction: l.faction });
    }
    const report = {
      before: current.length,
      after: entries.size,
      added,
      updated,
      missing,
      badFaction,
      renamed,
    };
    if (o.dryRun || missing.length || badFaction.length) return report;
    await writeSet(tx, s.id, [...entries.values()]);
    await markChanged(tx, s, { economy: true });
    await logSeason(tx, o.adminId, code, 'set_import', {
      mode: o.mode,
      added,
      updated,
      after: entries.size,
    });
    return report;
  });
}

export async function seasonSetView(db: Db, settings: Settings, s: SeasonRow) {
  const { rows } = await db.execute<{
    card_id: number;
    number: number;
    rarity: Rarity;
    faction: string | null;
    name: string;
    year: number | null;
  }>(sql`
    select sc.card_id, sc.number, sc.rarity, sc.faction, g.name,
      extract(year from g.first_release_date)::int as year
    from season_cards sc join cards c on c.id = sc.card_id join games g on g.id = c.game_id
    where sc.season_id = ${s.id} order by sc.number
  `);
  const target = (await settings.economy(s.id))['seasonSet.distribution'];
  const counts: Partial<Record<Rarity, number>> = {};
  for (const r of rows) counts[r.rarity] = (counts[r.rarity] ?? 0) + 1;
  return {
    entries: rows.map((r) => ({
      cardId: r.card_id,
      number: r.number,
      rarity: r.rarity,
      faction: r.faction,
      name: r.name,
      year: r.year,
    })),
    counts,
    target,
    issues: setDistributionIssues(counts, target),
  };
}

// ---------------------------------------------------------------------------------------------
// Économie de la saison.

export async function seasonEconomy(db: Exec, seasonId: number) {
  const rows = await db
    .select({
      key: economyConfig.key,
      value: economyConfig.value,
      seasonId: economyConfig.seasonId,
    })
    .from(economyConfig);
  const { config, sources } = resolveEconomy(rows, seasonId);
  return ECONOMY_KEYS.map((key) => ({ key, value: config[key], source: sources[key] }));
}

export async function setSeasonEconomy(
  db: Db,
  settings: Settings,
  code: string,
  key: string,
  value: unknown,
  adminId: number,
): Promise<void> {
  if (!isEconomyKey(key)) throw new ApiError(404, 'unknown_economy_key');
  const s = await findSeason(db, code);
  // Quêtes de saison (retours D4) : du contenu, corrigeable même saison lancée (les quêtes déjà
  // réclamées restent acquises, par code) ; elles ne changent ni les taux ni la simulation.
  const quests = key === 'quests.season';
  if (!quests) assertEditable(s);
  await db.transaction(async (tx) => {
    if (value === null) {
      await tx
        .delete(economyConfig)
        .where(and(eq(economyConfig.seasonId, s.id), eq(economyConfig.key, key)));
    } else {
      const parsed = parseEconomyValue(key, value);
      if (!parsed.ok)
        throw new ApiError(400, 'invalid_economy_value', { key, error: parsed.error });
      await tx.execute(sql`
        insert into economy_config (season_id, key, value, updated_by, updated_at)
        values (${s.id}, ${key}, ${JSON.stringify(parsed.value)}::jsonb, ${adminId}, now())
        on conflict (coalesce(season_id, 0), key)
        do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()
      `);
    }
    if (!isSeasonLocked(s.status as SeasonStatus)) await markChanged(tx, s, { economy: !quests });
    await logSeason(tx, adminId, code, 'economy', { key, reset: value === null });
  });
  settings.invalidate();
}

/** Simulation de la saison (`sim:economy`) avec ses réglages, sur le profil cible. */
export async function simulateSeason(
  db: Db,
  settings: Settings,
  code: string,
): Promise<SimulationResult> {
  const s = await findSeason(db, code);
  const eco = await settings.economy(s.id);
  const target = eco['planner.simulationTarget'];
  const profile = SIM_PROFILES.find((p) => p.name === target.profile);
  if (!profile) throw new ApiError(400, 'unknown_profile');
  const day = 86_400_000;
  // Saison sans date de fin : 6 semaines de jeu par défaut (S0, §26.3 quater).
  const playDays = s.playEndsAt
    ? Math.round((s.playEndsAt.getTime() - s.startsAt.getTime()) / day)
    : 42;
  const seasonDays =
    s.endsAt && s.playEndsAt
      ? Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / day)
      : playDays + 7;
  const { rows: pool } = await db.execute<{ rarity: Rarity; n: number }>(sql`
    select d.rarity, d.n from draw_pool_counts d join pack_types p on p.id = d.pack_type_id
    where p.code = 'standard'
  `);
  const classicPool = Object.fromEntries(RARITY_KEYS.map((r) => [r, 0])) as Record<Rarity, number>;
  for (const r of pool) classicPool[r.rarity] = r.n;
  const { rows: shop } = await db.execute<{ avg: number | null }>(sql`
    select avg(cost)::float as avg from pack_types where is_active and filter ? 'set'
  `);
  const summary = simulateProfile(
    profile,
    {
      classicPool,
      shopPrice: Math.round(shop[0]?.avg ?? eco['shop.prices'].medium),
      seasonDays,
      seasonPlayDays: playDays,
      seasons: true,
    },
    eco as EconomyConfig,
    { days: seasonDays, players: 200, seed: 1, checkpoints: [seasonDays] },
  );
  const season = summary.seasons[0];
  const result: SimulationResult = {
    ranAt: new Date().toISOString(),
    profile: profile.name,
    playDays,
    medianFinishDay: season?.finishedDay.median ?? null,
    finishedShare: season?.finishedShare ?? 0,
  };
  await db.update(seasons).set({ simulation: result }).where(eq(seasons.id, s.id));
  return result;
}

// ---------------------------------------------------------------------------------------------
// Liste de contrôle.

export async function seasonChecklist(
  db: Db,
  settings: Settings,
  code: string,
): Promise<CheckResult[]> {
  const s = await findSeason(db, code);
  const eco = await settings.economy(s.id);
  const others = await db.select().from(seasons);
  const out: CheckResult[] = [];
  const push = (key: CheckResult['key'], ok: boolean, detail: string) =>
    out.push({ key, ok, detail: detail || CHECK_LABELS[key] });

  // Dates : fin connue, sans chevauchement avec une autre saison.
  const overlap = others.find(
    (o) =>
      o.id !== s.id &&
      o.startsAt < (s.endsAt ?? new Date(8.64e15)) &&
      (o.endsAt ?? new Date(8.64e15)) > s.startsAt,
  );
  push(
    'dates',
    !!s.endsAt && !overlap,
    !s.endsAt
      ? 'Pas de date de fin.'
      : overlap
        ? `Chevauche ${overlap.code}.`
        : `Du ${s.startsAt.toISOString().slice(0, 10)} au ${s.endsAt.toISOString().slice(0, 10)}.`,
  );

  const { rows: counts } = await db.execute<{ rarity: Rarity; n: number }>(sql`
    select rarity, count(*)::int as n from season_cards where season_id = ${s.id} group by rarity
  `);
  const issues = setDistributionIssues(
    Object.fromEntries(counts.map((c) => [c.rarity, c.n])),
    eco['seasonSet.distribution'],
  );
  const total = counts.reduce((a, c) => a + c.n, 0);
  push('set', total > 0 && !issues.length, issues.length ? issues.join(' · ') : `${total} cartes.`);

  const sim = simulationCheck(
    (s.simulation as SimulationResult | null) ?? null,
    eco['planner.simulationTarget'],
    s.economyChangedAt,
  );
  push('simulation', sim.ok, sim.detail);

  // Assez de missions actives pour en tirer `count` différentes par jour et par semaine.
  const active = (period: 'day' | 'week') =>
    eco['missions.pool'].filter(
      (m) => m.weight > 0 && MISSIONS_BY_CODE.get(m.code)?.period === period,
    ).length;
  const passOk =
    eco['pass.rewards'].length > 0 &&
    eco['pass.tiers'] > 0 &&
    eco['missions.daily'].count > 0 &&
    eco['missions.weekly'].count > 0 &&
    active('day') >= eco['missions.daily'].count &&
    active('week') >= eco['missions.weekly'].count;
  push(
    'pass',
    passOk,
    `${eco['pass.tiers']} paliers, ${eco['pass.rewards'].length} récompenses, missions ${eco['missions.daily'].count}/jour parmi ${active('day')} et ${eco['missions.weekly'].count}/semaine parmi ${active('week')}.`,
  );

  const [theme] = await db.select().from(uiThemes).where(eq(uiThemes.slug, s.themeSlug));
  const contrast = theme ? themeContrastIssues(theme.vars as ThemeVars) : ['thème introuvable'];
  const cosmeticsOk = !!s.cardDesign && !contrast.length && !!s.previewValidatedAt;
  push(
    'cosmetics',
    cosmeticsOk,
    !s.cardDesign
      ? 'Carte de saison à dessiner.'
      : contrast.length
        ? `Thème : ${contrast.join(' · ')}`
        : !s.previewValidatedAt
          ? 'À valider en aperçu.'
          : 'Validés en aperçu.',
  );

  const ann = await db
    .select({ kind: seasonAnnouncements.kind })
    .from(seasonAnnouncements)
    .where(eq(seasonAnnouncements.seasonId, s.id));
  const missing = ANNOUNCEMENT_KINDS.filter((k) => !ann.some((a) => a.kind === k));
  push(
    'announcements',
    !missing.length,
    missing.length ? `Manquent : ${missing.join(', ')}.` : 'Les 4 annonces sont rédigées.',
  );

  const approvals = await db
    .select({ username: users.username })
    .from(seasonApprovals)
    .innerJoin(users, eq(users.id, seasonApprovals.adminId))
    .where(eq(seasonApprovals.seasonId, s.id));
  push(
    'approvals',
    approvals.length >= 2,
    approvals.length
      ? `Validée par ${approvals.map((a) => a.username).join(' et ')}.`
      : 'Aucune validation.',
  );
  return out;
}

/** Statut : prête (liste cochée), programmée (prête, avant son début), ou retour en brouillon. */
export async function changeSeasonStatus(
  db: Db,
  settings: Settings,
  code: string,
  to: 'draft' | 'ready' | 'scheduled',
  adminId: number,
  now: Date,
): Promise<SeasonStatus> {
  const s = await findSeason(db, code);
  assertEditable(s);
  if (to === 'ready' || to === 'scheduled') {
    const checks = await seasonChecklist(db, settings, code);
    const failing = checks.filter((c) => !c.ok).map((c) => c.key);
    if (failing.length) throw new ApiError(409, 'checklist_incomplete', { failing });
  }
  if (to === 'scheduled' && s.startsAt <= now) throw new ApiError(409, 'season_start_passed');
  await db.update(seasons).set({ status: to }).where(eq(seasons.id, s.id));
  await logSeason(db, adminId, code, 'status', { from: s.status, to });
  return to;
}

export async function approveSeason(db: Db, code: string, adminId: number, approve: boolean) {
  const s = await findSeason(db, code);
  assertEditable(s);
  if (approve) {
    await db.insert(seasonApprovals).values({ seasonId: s.id, adminId }).onConflictDoNothing();
  } else {
    await db
      .delete(seasonApprovals)
      .where(and(eq(seasonApprovals.seasonId, s.id), eq(seasonApprovals.adminId, adminId)));
    if (s.status === 'ready' || s.status === 'scheduled') {
      await db.update(seasons).set({ status: 'draft' }).where(eq(seasons.id, s.id));
    }
  }
  await logSeason(db, adminId, code, approve ? 'approve' : 'unapprove');
}

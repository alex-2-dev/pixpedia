/**
 * Audit des taux de drop (`pnpm audit:drops`), en LECTURE SEULE.
 *
 *   pnpm audit:drops [--db postgres://…] [--out dossier] [--min-packs 50]
 *
 * Base : `AUDIT_DATABASE_URL`, sinon `DATABASE_URL`. Chaque connexion est forcée en lecture
 * seule (`default_transaction_read_only`). Conseillé : une copie de la prod restaurée depuis
 * la dernière sauvegarde (`~/pixpedia-backups/`), jamais la prod elle-même.
 *
 * Pour chaque ouverture, le taux attendu est recalculé EXACTEMENT avec les règles du serveur
 * (shared `drop-model.ts`) : taux du type de pack en vigueur à cette date, garantie Boss du
 * pack classique (compteur reconstitué ouverture par ouverture), garantie Hall of Fame du
 * pack de saison, repli des packs de set, emplacement garanti des packs combat, collection,
 * clan et parrainage. Sorties : rapport HTML (graphiques en SVG) et CSV.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type pg from 'pg';
import { createDb } from '../packages/db/src/index';
import {
  CLASSIC_PACK_ODDS,
  DEFAULT_PACK_ODDS,
  ECONOMY_DEFAULTS,
  PACK_SIZE,
  PITY_THRESHOLD,
  RARITY_KEYS,
  addDist,
  binomAcceptance,
  binomTails,
  binomTwoSided,
  bossPlus,
  chiSquare,
  classicPackExpectation,
  forcedMissingCards,
  guaranteedPackExpectation,
  holm,
  oddsRoundingIssues,
  packOddsSchema,
  parisDayKey,
  rarityRank,
  resolveEconomy,
  seasonDailyStock,
  seasonPackExpectation,
  wilson,
  zeroDist,
  type EconomyConfig,
  type Rarity,
  type RarityDist,
  type SlotOdds,
} from '../packages/shared/src/index';

const { values: args } = parseArgs({
  options: {
    db: { type: 'string' },
    out: { type: 'string' },
    'min-packs': { type: 'string', default: '50' },
  },
});
const url = args.db ?? process.env.AUDIT_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error('Base introuvable : --db, AUDIT_DATABASE_URL ou DATABASE_URL');
const MIN_PACKS = Number(args['min-packs']);
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const outDir = args.out ?? join(homedir(), 'pixpedia-audits', `drops-${stamp}`);

// Lecture seule imposée par le serveur pour toute la session (aucune écriture possible).
const readOnlyUrl = new URL(url);
readOnlyUrl.searchParams.set('options', '-c default_transaction_read_only=on');
const { pool } = createDb(readOnlyUrl.toString());
const q = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
  (await pool.query<T>(text, values)).rows;

// ---------------------------------------------------------------------------------------
// Catégories de packs.

type Category =
  | 'classique'
  | 'boutique'
  | 'saison'
  | 'combat'
  | 'événement'
  | 'collection'
  | 'clan'
  | 'parrainage'
  | 'abonné';
const CATEGORY_LABEL: Record<Category, string> = {
  classique: 'Classique (pack de base)',
  boutique: 'Boutique (packs de set, en éclats)',
  saison: 'Saison',
  combat: 'Combat (tutoriel et victoires)',
  événement: 'Événement',
  collection: 'Collection',
  clan: 'Clan',
  parrainage: 'Parrainage et bienvenue',
  abonné: 'Pack abonné Pixpedia+ (cartes liées)',
};

function categoryOf(code: string, isSet: boolean): Category {
  if (isSet) return 'boutique';
  if (code === 'standard') return 'classique';
  if (code === 'season') return 'saison';
  if (code === 'combat') return 'combat';
  if (code === 'collection') return 'collection';
  if (code === 'clan') return 'clan';
  if (code === 'referral' || code === 'welcome') return 'parrainage';
  if (code === 'subscriber') return 'abonné';
  return 'événement';
}

// ---------------------------------------------------------------------------------------
// Chargement (lecture seule).

interface UserRow {
  id: number;
  username: string;
  role: string;
  pity_counter: number;
  favorite_franchise_id: number | null;
  admin_group: boolean;
}
interface OpeningRow {
  id: string;
  user_id: number;
  code: string;
  is_set: boolean;
  type_id: number;
  type_odds: unknown;
  opened_at: Date;
  revealed_count: number;
  cards: { cardId: number; rarity: Rarity }[];
}

async function load() {
  const [users, openings, seasons, economyRows, seasonCards, ownedSeason, setCounts, current] =
    await Promise.all([
      q<UserRow>(`
        select u.id, u.username, u.role, u.pity_counter, u.favorite_franchise_id,
          exists (select 1 from discord_links l1 join discord_links l2 on l2.discord_id = l1.discord_id
                  join users a on a.id = l2.user_id
                  where l1.user_id = u.id and a.role <> 'player') as admin_group
        from users u`),
      q<OpeningRow>(`
        select po.id, po.user_id, pt.code, (pt.filter -> 'set') is not null as is_set,
          pt.id as type_id, pt.odds as type_odds, po.opened_at, po.revealed_count, po.cards
        from pack_openings po join pack_types pt on pt.id = po.pack_type_id
        order by po.user_id, po.opened_at, po.id`),
      q<{ id: number; code: string; starts_at: Date; play_ends_at: Date | null }>(
        `select id, code, starts_at, play_ends_at from seasons`,
      ),
      q<{ key: string; value: unknown; season_id: number | null }>(
        `select key, value, season_id from economy_config`,
      ),
      q<{ season_id: number; card_id: number; rarity: Rarity }>(
        `select season_id, card_id, rarity from season_cards`,
      ),
      q<{ user_id: number; season_id: number; card_id: number; at: Date }>(`
        select user_id, season_id, card_id, first_obtained_at as at
        from user_cards where season_id is not null`),
      q<{ type_id: number; rarity: Rarity; n: number }>(`
        select pt.id as type_id, sdc.rarity, sdc.n
        from pack_types pt
        join sets s on s.type = pt.filter -> 'set' ->> 'type' and s.key = pt.filter -> 'set' ->> 'key'
          and s.series_id = (select id from series order by id desc limit 1)
        join set_draw_counts sdc on sdc.set_id = s.id`),
      q<{ id: number; rarity: Rarity }>(`select id, rarity from cards`),
    ]);
  const rows = economyRows.map((r) => ({ key: r.key, value: r.value, seasonId: r.season_id }));
  const eco = (seasonId: number | null): EconomyConfig => resolveEconomy(rows, seasonId).config;
  return { users, openings, seasons, eco, seasonCards, ownedSeason, setCounts, current };
}

// ---------------------------------------------------------------------------------------
// Taux attendus par ouverture.

/**
 * Changement de taux du pack classique (lot 1, 15/10) : avant, taux par emplacement
 * (`DEFAULT_PACK_ODDS`, toujours au moins une Combo) ; après, taux par carte. La date est
 * retrouvée dans les données : premier pack classique sans Combo ou mieux.
 */
function classicCutover(openings: OpeningRow[]): Date | null {
  let first: Date | null = null;
  for (const o of openings) {
    if (o.code !== 'standard') continue;
    if (!o.cards.some((c) => rarityRank(c.rarity) >= rarityRank('combo'))) {
      if (!first || o.opened_at < first) first = o.opened_at;
    }
  }
  return first;
}

interface Evaluated {
  opening: OpeningRow;
  category: Category;
  observed: RarityDist;
  expected: RarityDist;
  /** Exclue des tests (règle voulue qui change la rareté) : raison. */
  excluded: string | null;
  pityBefore?: number;
  protectedSlots?: number;
}

function observedOf(o: OpeningRow): RarityDist {
  const d = zeroDist();
  for (const c of o.cards) d[c.rarity] += 1;
  return d;
}

async function evaluate(data: Awaited<ReturnType<typeof load>>) {
  const { users, openings, seasons, eco, seasonCards, ownedSeason, setCounts } = data;
  const cutover = classicCutover(openings);
  const globalEco = eco(null);
  const seasonById = new Map(seasons.map((s) => [s.id, s]));
  const hofBySeason = new Map<number, Set<number>>();
  const sizeBySeason = new Map<number, number>();
  for (const c of seasonCards) {
    sizeBySeason.set(c.season_id, (sizeBySeason.get(c.season_id) ?? 0) + 1);
    if (c.rarity === 'hof') {
      const s = hofBySeason.get(c.season_id) ?? new Set<number>();
      s.add(c.card_id);
      hofBySeason.set(c.season_id, s);
    }
  }
  const ownedByUser = new Map<number, { season: number; card: number; at: number }[]>();
  for (const r of ownedSeason) {
    const list = ownedByUser.get(r.user_id) ?? [];
    list.push({ season: r.season_id, card: r.card_id, at: r.at.getTime() });
    ownedByUser.set(r.user_id, list);
  }
  const countsByType = new Map<number, Map<Rarity, number>>();
  for (const c of setCounts) {
    const m = countsByType.get(c.type_id) ?? new Map<Rarity, number>();
    m.set(c.rarity, c.n);
    countsByType.set(c.type_id, m);
  }
  // Saison en cours à une date : celle dont la fenêtre de jeu la contient.
  const seasonAt = (t: Date) =>
    seasons.find((s) => t >= s.starts_at && (s.play_ends_at === null || t < s.play_ends_at)) ??
    null;

  const evaluated: Evaluated[] = [];
  const checks = {
    pityViolations: [] as { user: string; openingId: string; counter: number }[],
    pityMismatch: [] as { user: string; reconstructed: number; stored: number }[],
    seasonGuarantee: [] as { user: string; openingId: string; since: number }[],
  };
  const userById = new Map(users.map((u) => [u.id, u]));
  const byUser = new Map<number, OpeningRow[]>();
  for (const o of openings) {
    const list = byUser.get(o.user_id) ?? [];
    list.push(o);
    byUser.set(o.user_id, list);
  }

  for (const [userId, list] of byUser) {
    const user = userById.get(userId)!;
    let pity = 0;
    const sinceHof = new Map<number, number>();
    const firstSeasonPackOfDay = new Set<string>();
    list.forEach((o, index) => {
      const category = categoryOf(o.code, o.is_set);
      const observed = observedOf(o);
      let expected: RarityDist;
      let excluded: string | null = null;
      let pityBefore: number | undefined;
      let protectedSlots: number | undefined;
      if (category === 'classique' || category === 'boutique') {
        pityBefore = pity;
        const before = cutover && o.code === 'standard' && o.opened_at < cutover;
        const slots: SlotOdds[] = before ? DEFAULT_PACK_ODDS : packOddsSchema.parse(o.type_odds);
        const counts = countsByType.get(o.type_id);
        const available = (r: Rarity) =>
          category === 'boutique' ? (counts?.get(r) ?? 0) > 0 : true;
        expected = classicPackExpectation(slots, pity, available).expected;
        const hasBossPlus = o.cards.some((c) => rarityRank(c.rarity) >= rarityRank('boss'));
        if (pity >= PITY_THRESHOLD && !hasBossPlus && category === 'classique')
          checks.pityViolations.push({ user: user.username, openingId: o.id, counter: pity });
        // Premier pack de la vie du compte, franchise favorite choisie (§26.10) : la 5e carte
        // est remplacée par un jeu de la franchise, Combo ou mieux si possible.
        if (index === 0 && category === 'classique' && user.favorite_franchise_id)
          excluded = 'premier pack (franchise favorite)';
        pity = hasBossPlus ? 0 : pity + 1;
      } else if (category === 'saison') {
        const season = seasonAt(o.opened_at);
        const seasonEco = eco(season?.id ?? null);
        const sid = season?.id ?? -1;
        const since = sinceHof.get(sid) ?? 0;
        const every = seasonEco['seasonPack.hofGuaranteeEvery'];
        const guarantee = since + 1 >= every;
        const t = o.opened_at.getTime();
        const owned = (ownedByUser.get(userId) ?? []).filter((r) => r.season === sid && r.at < t);
        const hof = hofBySeason.get(sid) ?? new Set<number>();
        const missingHof = [...hof].some((id) => !owned.some((r) => r.card === id));
        expected = seasonPackExpectation(seasonEco['seasonPack.odds'], guarantee, missingHof);
        if (guarantee && missingHof && !o.cards.some((c) => c.rarity === 'hof'))
          checks.seasonGuarantee.push({ user: user.username, openingId: o.id, since });
        // Protection anti-doublon : 1er pack du jour pris sur le stock du jour.
        const dayKey = `${sid}:${parisDayKey(o.opened_at)}`;
        if (!firstSeasonPackOfDay.has(dayKey) && season) {
          firstSeasonPackOfDay.add(dayKey);
          const fromDaily =
            seasonDailyStock(
              seasonEco['seasonPack.hours'],
              { startsAt: season.starts_at, playEndsAt: season.play_ends_at },
              0,
              o.opened_at,
            ).available > 0;
          const completion = owned.length / Math.max(1, sizeBySeason.get(sid) ?? 1);
          const forced = fromDaily
            ? forcedMissingCards(completion, seasonEco['seasonPack.antiDuplicate'])
            : 0;
          if (forced > 0) {
            protectedSlots = forced;
            excluded = `protection anti-doublon (${forced} carte${forced > 1 ? 's' : ''} qui manque${forced > 1 ? 'nt' : ''})`;
          }
        }
        sinceHof.set(sid, o.cards.some((c) => c.rarity === 'hof') ? 0 : since + 1);
      } else if (category === 'combat') {
        const c = globalEco.combatPack;
        expected = guaranteedPackExpectation(c.odds as SlotOdds, c.size, c.guaranteedRarity);
      } else if (category === 'collection') {
        const c = globalEco.collectionPack;
        expected = guaranteedPackExpectation(
          globalEco['classicPack.odds'] as SlotOdds,
          c.size,
          c.guaranteedRarity,
        );
      } else if (category === 'clan') {
        const c = globalEco.clans.clanPack;
        expected = guaranteedPackExpectation(c.odds as SlotOdds, c.size, c.guaranteedRarity);
      } else if (category === 'parrainage') {
        expected = guaranteedPackExpectation(
          globalEco['classicPack.odds'] as SlotOdds,
          PACK_SIZE,
          'starter',
        );
      } else if (category === 'abonné') {
        expected = guaranteedPackExpectation(
          globalEco['classicPack.odds'] as SlotOdds,
          globalEco.subscription.dailyPackCards,
          'starter',
        );
      } else {
        expected = classicPackExpectation(CLASSIC_PACK_ODDS, Number.NEGATIVE_INFINITY).expected;
      }
      evaluated.push({
        opening: o,
        category,
        observed,
        expected,
        excluded,
        pityBefore,
        protectedSlots,
      });
    });
    if (pity !== user.pity_counter)
      checks.pityMismatch.push({
        user: user.username,
        reconstructed: pity,
        stored: user.pity_counter,
      });
  }
  return { evaluated, checks, cutover, seasonById };
}

// ---------------------------------------------------------------------------------------
// Agrégats et tests.

interface Agg {
  packs: number;
  cards: number;
  observed: RarityDist;
  expected: RarityDist;
}
const emptyAgg = (): Agg => ({ packs: 0, cards: 0, observed: zeroDist(), expected: zeroDist() });
function addTo(a: Agg, e: Evaluated) {
  a.packs += 1;
  a.cards += e.opening.cards.length;
  a.observed = addDist(a.observed, e.observed);
  a.expected = addDist(a.expected, e.expected);
}

interface Tested extends Agg {
  hof: { k: number; p: number; ci: { low: number; high: number }; pValue: number; dir: string };
  bossPlus: {
    k: number;
    p: number;
    ci: { low: number; high: number };
    pValue: number;
    dir: string;
  };
  chi2: { stat: number; df: number; p: number };
  minP: number;
}

function test(a: Agg): Tested {
  const one = (k: number, exp: number) => {
    const p = a.cards ? exp / a.cards : 0;
    const tails = binomTails(k, a.cards, p);
    return {
      k,
      p,
      ci: wilson(k, a.cards),
      pValue: binomTwoSided(k, a.cards, p),
      dir: k < exp ? (tails.low < 0.5 ? 'bas' : '≈') : k > exp ? 'haut' : '≈',
    };
  };
  const hof = one(a.observed.hof, a.expected.hof);
  const bp = one(Math.round(bossPlus(a.observed)), bossPlus(a.expected));
  const chi2 = chiSquare(
    RARITY_KEYS.map((r) => a.observed[r]),
    RARITY_KEYS.map((r) => a.expected[r]),
  );
  return { ...a, hof, bossPlus: bp, chi2, minP: Math.min(hof.pValue, bp.pValue, chi2.p) };
}

function classify(t: Tested): string {
  if (t.packs < MIN_PACKS) return 'échantillon trop petit';
  const outside = t.hof.pValue < 0.05 || t.bossPlus.pValue < 0.05 || t.chi2.p < 0.05;
  if (!outside) return 'normal';
  if (t.minP < 0.001) return 'statistiquement impossible';
  const low = t.hof.dir === 'bas' || t.bossPlus.dir === 'bas';
  return low ? 'malchance plausible' : 'chance plausible';
}

// ---------------------------------------------------------------------------------------
// Rendu.

const pct = (x: number, d = 3) => `${(x * 100).toFixed(d)} %`;
const fmtP = (p: number) => (p < 0.0001 ? p.toExponential(1) : p.toFixed(4));
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: Record<string, unknown>[]) =>
  rows.length
    ? [
        Object.keys(rows[0]!).join(';'),
        ...rows.map((r) => Object.values(r).map(csvCell).join(';')),
      ].join('\n') + '\n'
    : '';

/** Graphique en entonnoir : taux observé par joueur selon le nombre de cartes, bornes 95 % et 99,9 %. */
function funnel(
  title: string,
  points: { label: string; n: number; k: number; cls: string }[],
  p: number,
): string {
  const W = 640;
  const H = 300;
  const pad = { l: 56, r: 16, t: 28, b: 40 };
  const maxN = Math.max(100, ...points.map((x) => x.n));
  const rates = points.map((x) => x.k / Math.max(1, x.n));
  const maxY = Math.max(p * 3, ...rates.filter((r, i) => points[i]!.n >= 250)) * 1.1;
  const xs = (n: number) =>
    pad.l + ((Math.log10(Math.max(n, 10)) - 1) / (Math.log10(maxN) - 1)) * (W - pad.l - pad.r);
  const ys = (r: number) => H - pad.b - (Math.min(r, maxY) / maxY) * (H - pad.t - pad.b);
  const grid: number[] = [];
  for (let n = 10; n <= maxN; n *= 1.15) grid.push(Math.round(n));
  grid.push(maxN);
  const band = (alpha: number) => {
    const lo = grid.map(
      (n) => `${xs(n).toFixed(1)},${ys(binomAcceptance(n, p, alpha).low / n).toFixed(1)}`,
    );
    const hi = grid.map(
      (n) => `${xs(n).toFixed(1)},${ys(binomAcceptance(n, p, alpha).high / n).toFixed(1)}`,
    );
    return { lo: lo.join(' '), hi: hi.join(' ') };
  };
  const b95 = band(0.05);
  const b999 = band(0.001);
  const color: Record<string, string> = {
    normal: 'var(--ok)',
    'échantillon trop petit': 'var(--dim)',
    'malchance plausible': 'var(--warn)',
    'chance plausible': 'var(--warn)',
    'statistiquement impossible': 'var(--bad)',
  };
  const ticksX = [10, 100, 1000, 10000, 100000].filter((n) => n <= maxN);
  const ticksY = [0, maxY / 2, maxY];
  return `<figure><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
  <line x1="${pad.l}" y1="${H - pad.b}" x2="${W - pad.r}" y2="${H - pad.b}" class="axis"/>
  <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${H - pad.b}" class="axis"/>
  ${ticksX.map((n) => `<text x="${xs(n)}" y="${H - pad.b + 16}" class="tick" text-anchor="middle">${n.toLocaleString('fr-FR')}</text>`).join('')}
  ${ticksY.map((r) => `<text x="${pad.l - 6}" y="${ys(r) + 4}" class="tick" text-anchor="end">${(r * 100).toFixed(2)} %</text>`).join('')}
  <text x="${(W + pad.l) / 2}" y="${H - 6}" class="tick" text-anchor="middle">cartes tirées (échelle log)</text>
  <polyline points="${b999.lo}" class="band999"/><polyline points="${b999.hi}" class="band999"/>
  <polyline points="${b95.lo}" class="band95"/><polyline points="${b95.hi}" class="band95"/>
  <line x1="${pad.l}" y1="${ys(p)}" x2="${W - pad.r}" y2="${ys(p)}" class="expected"/>
  ${points
    .map(
      (x) =>
        `<circle cx="${xs(x.n).toFixed(1)}" cy="${ys(x.k / Math.max(1, x.n)).toFixed(1)}" r="4" fill="${color[x.cls] ?? 'var(--dim)'}"><title>${esc(x.label)} : ${x.k} / ${x.n} (${pct(x.k / Math.max(1, x.n), 2)}) · ${esc(x.cls)}</title></circle>`,
    )
    .join('')}
  </svg><p class="legend"><span class="sw expected"></span> taux attendu · <span class="sw band95"></span> 95 % des joueurs devraient être dedans · <span class="sw band999"></span> 99,9 %</p></figure>`;
}

/** Histogramme des p-valeurs : sous l'hypothèse « taux justes », elles sont uniformes. */
function pHistogram(title: string, ps: number[]): string {
  const W = 640;
  const H = 200;
  const pad = { l: 40, r: 10, t: 20, b: 34 };
  const bins = Array.from({ length: 10 }, () => 0);
  for (const p of ps) bins[Math.min(9, Math.floor(p * 10))]! += 1;
  const max = Math.max(1, ...bins, ps.length / 10);
  const bw = (W - pad.l - pad.r) / 10;
  const y = (v: number) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const uniform = ps.length / 10;
  return `<figure><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
  ${bins
    .map(
      (v, i) =>
        `<rect x="${pad.l + i * bw + 2}" y="${y(v)}" width="${bw - 4}" height="${H - pad.b - y(v)}" class="bar"><title>${v} joueurs</title></rect><text x="${pad.l + i * bw + bw / 2}" y="${H - pad.b + 14}" class="tick" text-anchor="middle">${(i / 10).toFixed(1)}</text>`,
    )
    .join('')}
  <line x1="${pad.l}" y1="${y(uniform)}" x2="${W - pad.r}" y2="${y(uniform)}" class="expected"/>
  <text x="${(W + pad.l) / 2}" y="${H - 4}" class="tick" text-anchor="middle">p-valeur (χ² par joueur)</text>
  </svg><p class="legend"><span class="sw expected"></span> attendu si les taux sont justes (répartition uniforme)</p></figure>`;
}

// ---------------------------------------------------------------------------------------

async function main() {
  const data = await load();
  const { evaluated, checks, cutover } = await evaluate(data);
  const userById = new Map(data.users.map((u) => [u.id, u]));
  const isStaff = (id: number) => {
    const u = userById.get(id)!;
    return u.role !== 'player' || u.admin_group;
  };

  // Joueur × catégorie (comptes de l'équipe exclus, ouvertures à règle spéciale exclues).
  const perPlayer = new Map<
    string,
    { userId: number; category: Category; agg: Agg; skipped: number }
  >();
  const perStaff = new Map<
    string,
    { userId: number; category: Category; agg: Agg; skipped: number }
  >();
  const perCategory = new Map<Category, Agg>();
  const perCategoryAll = new Map<Category, Agg>();
  const perDay = new Map<string, Agg>();
  const special = new Map<string, Agg>();
  for (const e of evaluated) {
    const staff = isStaff(e.opening.user_id);
    const all = perCategoryAll.get(e.category) ?? emptyAgg();
    addTo(all, e);
    perCategoryAll.set(e.category, all);
    if (e.excluded) {
      const key = `${e.category} · ${e.excluded.replace(/\(\d.*\)/, '').trim()}`;
      const s = special.get(key) ?? emptyAgg();
      addTo(s, e);
      special.set(key, s);
    }
    const key = `${e.opening.user_id}:${e.category}`;
    if (staff) {
      const row = perStaff.get(key) ?? {
        userId: e.opening.user_id,
        category: e.category,
        agg: emptyAgg(),
        skipped: 0,
      };
      if (e.excluded) row.skipped += 1;
      else addTo(row.agg, e);
      perStaff.set(key, row);
      continue;
    }
    const row = perPlayer.get(key) ?? {
      userId: e.opening.user_id,
      category: e.category,
      agg: emptyAgg(),
      skipped: 0,
    };
    if (e.excluded) row.skipped += 1;
    else addTo(row.agg, e);
    perPlayer.set(key, row);
    if (e.excluded) continue;
    const c = perCategory.get(e.category) ?? emptyAgg();
    addTo(c, e);
    perCategory.set(e.category, c);
    if (e.category === 'classique' || e.category === 'saison') {
      const d = `${parisDayKey(e.opening.opened_at)}|${e.category}`;
      const a = perDay.get(d) ?? emptyAgg();
      addTo(a, e);
      perDay.set(d, a);
    }
  }

  const players = [...perPlayer.values()]
    .filter((r) => r.agg.packs > 0)
    .map((r) => {
      const t = test(r.agg);
      return { ...r, user: userById.get(r.userId)!, t, cls: classify(t) };
    })
    .sort((a, b) => a.category.localeCompare(b.category) || b.t.packs - a.t.packs);
  const staffRows = [...perStaff.values()]
    .filter((r) => r.agg.packs > 0)
    .map((r) => {
      const t = test(r.agg);
      return { ...r, user: userById.get(r.userId)!, t, cls: classify(t) };
    })
    .sort((a, b) => a.category.localeCompare(b.category) || b.t.packs - a.t.packs);
  // Correction de Holm sur tous les tests des lignes d'au moins MIN_PACKS packs (3 par ligne).
  const big = [...players, ...staffRows].filter((r) => r.t.packs >= MIN_PACKS);
  const flat = big.flatMap((r) => [r.t.hof.pValue, r.t.bossPlus.pValue, r.t.chi2.p]);
  const adjusted = holm(flat);
  const adjustedOf = new Map(big.map((r, i) => [r, Math.min(...adjusted.slice(3 * i, 3 * i + 3))]));
  const globals = [...perCategory.entries()].map(([c, a]) => ({ c, t: test(a) }));
  const days = [...perDay.entries()]
    .map(([k, a]) => {
      const [day, category] = k.split('|') as [string, Category];
      return { day, category, t: test(a) };
    })
    .sort((a, b) => a.category.localeCompare(b.category) || a.day.localeCompare(b.day));

  // Contrôles.
  const changed = await q<{ tiree: Rarity; actuelle: Rarity; n: number }>(`
    with c as (select (e ->> 'cardId')::int as card, e ->> 'rarity' as r
               from pack_openings po, jsonb_array_elements(po.cards) e
               where po.cards -> 0 ->> 'seasonId' is null)
    select c.r as tiree, k.rarity as actuelle, count(*)::int as n
    from c join cards k on k.id = c.card where c.r <> k.rarity group by 1, 2 order by 3 desc`);
  const [{ total_classic_cards, missing_cards }] = await q<{
    total_classic_cards: number;
    missing_cards: number;
  }>(`
    with c as (select (e ->> 'cardId')::int as card from pack_openings po, jsonb_array_elements(po.cards) e
               where po.cards -> 0 ->> 'seasonId' is null)
    select count(*)::int as total_classic_cards,
           count(*) filter (where not exists (select 1 from cards k where k.id = c.card))::int as missing_cards
    from c`);
  const unrevealed = await q<{ username: string; n: number; oldest: Date }>(`
    select u.username, count(*)::int as n, min(po.opened_at) as oldest
    from pack_openings po join users u on u.id = po.user_id
    where po.revealed_count < jsonb_array_length(po.cards)
      and po.opened_at < now() - interval '1 day'
    group by 1 order by 2 desc`);
  const oddsChecked = new Map<string, ReturnType<typeof oddsRoundingIssues>>();
  const globalEco = data.eco(null);
  const toCheck: [string, SlotOdds][] = [
    ['classicPack.odds', globalEco['classicPack.odds'] as SlotOdds],
    ['seasonPack.odds (défaut)', ECONOMY_DEFAULTS['seasonPack.odds'] as SlotOdds],
    ['combatPack.odds', globalEco.combatPack.odds as SlotOdds],
    ['clans.clanPack.odds', globalEco.clans.clanPack.odds as SlotOdds],
  ];
  for (const s of data.seasons)
    toCheck.push([`seasonPack.odds ${s.code}`, data.eco(s.id)['seasonPack.odds'] as SlotOdds]);
  // Emplacement garanti des packs tirés par drawStandardCards (taux renormalisés).
  const guaranteedSlot = (odds: SlotOdds, g: Rarity): SlotOdds => {
    const high = RARITY_KEYS.filter((r) => rarityRank(r) >= rarityRank(g));
    const total = high.reduce((a, r) => a + (odds[r] ?? 0), 0);
    return Object.fromEntries(high.map((r) => [r, ((odds[r] ?? 0) / total) * 100])) as SlotOdds;
  };
  toCheck.push([
    'combat, emplacement garanti',
    guaranteedSlot(globalEco.combatPack.odds as SlotOdds, globalEco.combatPack.guaranteedRarity),
  ]);
  toCheck.push([
    'collection, emplacement garanti',
    guaranteedSlot(
      globalEco['classicPack.odds'] as SlotOdds,
      globalEco.collectionPack.guaranteedRarity,
    ),
  ]);
  toCheck.push([
    'clan, emplacement garanti',
    guaranteedSlot(
      globalEco.clans.clanPack.odds as SlotOdds,
      globalEco.clans.clanPack.guaranteedRarity,
    ),
  ]);
  for (const [name, odds] of toCheck) oddsChecked.set(name, oddsRoundingIssues(odds));
  const shopFallback = await q<{ code: string; manque: string; ouvertures: number }>(`
    select pt.code, string_agg(r.rarity, ', ' order by r.ord) as manque,
      (select count(*)::int from pack_openings po where po.pack_type_id = pt.id) as ouvertures
    from pack_types pt
    join sets s on s.type = pt.filter -> 'set' ->> 'type' and s.key = pt.filter -> 'set' ->> 'key'
      and s.series_id = (select id from series order by id desc limit 1)
    cross join unnest(array['starter','bonus','combo','boss','final','hof']) with ordinality as r(rarity, ord)
    where pt.filter -> 'set' is not null
      and not exists (select 1 from set_draw_counts d where d.set_id = s.id and d.rarity = r.rarity and d.n > 0)
    group by pt.id, pt.code order by 3 desc, 1`);
  const excludedStaff = data.users.filter((u) => isStaff(u.id));

  // CSV.
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, 'joueurs.csv'),
    toCsv(
      players.map((r) => ({
        joueur: r.user.username,
        type: r.category,
        packs: r.t.packs,
        cartes: r.t.cards,
        ouvertures_exclues: r.skipped,
        ...Object.fromEntries(RARITY_KEYS.map((k) => [`obs_${k}`, r.t.observed[k]])),
        ...Object.fromEntries(RARITY_KEYS.map((k) => [`att_${k}`, r.t.expected[k].toFixed(2)])),
        taux_hof: r.t.cards ? (r.t.hof.k / r.t.cards).toFixed(5) : '',
        taux_hof_attendu: r.t.hof.p.toFixed(5),
        ic95_hof: `${r.t.hof.ci.low.toFixed(5)}-${r.t.hof.ci.high.toFixed(5)}`,
        p_hof: r.t.hof.pValue.toExponential(3),
        taux_bossplus: r.t.cards ? (r.t.bossPlus.k / r.t.cards).toFixed(5) : '',
        taux_bossplus_attendu: r.t.bossPlus.p.toFixed(5),
        ic95_bossplus: `${r.t.bossPlus.ci.low.toFixed(5)}-${r.t.bossPlus.ci.high.toFixed(5)}`,
        p_bossplus: r.t.bossPlus.pValue.toExponential(3),
        chi2: r.t.chi2.stat.toFixed(2),
        chi2_ddl: r.t.chi2.df,
        p_chi2: r.t.chi2.p.toExponential(3),
        classement: r.cls,
        p_min_ajustee_holm: adjustedOf.has(r) ? adjustedOf.get(r)!.toExponential(3) : '',
      })),
    ),
  );
  writeFileSync(
    join(outDir, 'global.csv'),
    toCsv(
      globals.map(({ c, t }) => ({
        type: c,
        packs: t.packs,
        cartes: t.cards,
        ...Object.fromEntries(
          RARITY_KEYS.map((k) => [`obs_${k}`, (t.observed[k] / t.cards).toFixed(5)]),
        ),
        ...Object.fromEntries(
          RARITY_KEYS.map((k) => [`att_${k}`, (t.expected[k] / t.cards).toFixed(5)]),
        ),
        p_chi2: t.chi2.p.toExponential(3),
      })),
    ),
  );
  writeFileSync(
    join(outDir, 'jours.csv'),
    toCsv(
      days.map(({ day, category, t }) => ({
        jour: day,
        type: category,
        packs: t.packs,
        cartes: t.cards,
        hof: t.hof.k,
        hof_attendu: (t.hof.p * t.cards).toFixed(2),
        bossplus: t.bossPlus.k,
        bossplus_attendu: (t.bossPlus.p * t.cards).toFixed(1),
        p_chi2: t.chi2.p.toExponential(3),
      })),
    ),
  );

  // HTML.
  const cls = (c: string) =>
    c === 'statistiquement impossible'
      ? 'bad'
      : c.includes('plausible')
        ? 'warn'
        : c === 'normal'
          ? 'ok'
          : 'dim';
  const rarityHead = RARITY_KEYS.map((r) => `<th>${r}</th>`).join('');
  const globalRows = globals
    .map(
      ({ c, t }) =>
        `<tr><th>${esc(CATEGORY_LABEL[c])}</th><td>${t.packs.toLocaleString('fr-FR')}</td>${RARITY_KEYS.map(
          (r) =>
            `<td>${pct(t.observed[r] / t.cards, 2)}<br><small>${pct(t.expected[r] / t.cards, 2)}</small></td>`,
        ).join(
          '',
        )}<td class="${t.chi2.p < 0.001 ? 'bad' : t.chi2.p < 0.05 ? 'warn' : 'ok'}">${fmtP(t.chi2.p)}</td></tr>`,
    )
    .join('');
  const specialRows = [...special.entries()]
    .map(([k, a]) => {
      const t = test(a);
      return `<tr><th>${esc(k)}</th><td>${t.packs}</td>${RARITY_KEYS.map(
        (r) =>
          `<td>${pct(t.observed[r] / t.cards, 2)}<br><small>${pct(t.expected[r] / t.cards, 2)}</small></td>`,
      ).join(
        '',
      )}<td class="${t.chi2.p < 0.001 ? 'bad' : t.chi2.p < 0.05 ? 'warn' : 'ok'}">${fmtP(t.chi2.p)}</td></tr>`;
    })
    .join('');
  const anomalies = players.filter((r) => r.cls !== 'normal' && r.cls !== 'échantillon trop petit');
  const smallFlag = players.filter((r) => r.t.packs < MIN_PACKS && r.t.minP < 0.05).length;
  const smallTotal = players.filter((r) => r.t.packs < MIN_PACKS).length;
  const bigFlag = players.filter((r) => r.t.packs >= MIN_PACKS && r.t.minP < 0.05).length;
  const bigTotal = players.filter((r) => r.t.packs >= MIN_PACKS).length;
  const rowsOf = (list: typeof players) =>
    list
      .map(
        (
          r,
        ) => `<tr class="${cls(r.cls)}"><th>${esc(r.user.username)}</th><td>${esc(r.category)}</td><td>${r.t.packs}</td><td>${r.t.cards}</td>
      <td>${r.t.hof.k} / ${(r.t.hof.p * r.t.cards).toFixed(1)}</td><td>${pct(r.t.hof.ci.low, 2)} – ${pct(r.t.hof.ci.high, 2)}</td><td>${fmtP(r.t.hof.pValue)}</td>
      <td>${r.t.bossPlus.k} / ${(r.t.bossPlus.p * r.t.cards).toFixed(1)}</td><td>${pct(r.t.bossPlus.ci.low, 2)} – ${pct(r.t.bossPlus.ci.high, 2)}</td><td>${fmtP(r.t.bossPlus.pValue)}</td>
      <td>${fmtP(r.t.chi2.p)}</td><td>${esc(r.cls)}${adjustedOf.has(r) ? `<br><small>p ajustée (Holm) ${fmtP(adjustedOf.get(r)!)}</small>` : ''}</td></tr>`,
      )
      .join('');
  const playerRows = rowsOf(players);
  const staffTable = rowsOf(staffRows);
  const dayRows = days
    .map(
      ({ day, category, t }) =>
        `<tr><td>${day}</td><td>${category}</td><td>${t.packs}</td><td>${t.hof.k} / ${(t.hof.p * t.cards).toFixed(1)}</td><td>${t.bossPlus.k} / ${(t.bossPlus.p * t.cards).toFixed(1)}</td><td class="${t.chi2.p < 0.001 ? 'bad' : t.chi2.p < 0.05 ? 'warn' : ''}">${fmtP(t.chi2.p)}</td></tr>`,
    )
    .join('');
  const charts = (['classique', 'saison'] as Category[])
    .map((c) => {
      const rows = players.filter((r) => r.category === c);
      const g = perCategory.get(c);
      if (!rows.length || !g) return '';
      const pts = (pick: (t: Tested) => number) =>
        rows.map((r) => ({ label: r.user.username, n: r.t.cards, k: pick(r.t), cls: r.cls }));
      return (
        funnel(
          `${CATEGORY_LABEL[c]} : Hall of Fame par joueur`,
          pts((t) => t.hof.k),
          g.expected.hof / g.cards,
        ) +
        funnel(
          `${CATEGORY_LABEL[c]} : Boss ou mieux par joueur`,
          pts((t) => t.bossPlus.k),
          bossPlus(g.expected) / g.cards,
        ) +
        pHistogram(
          `${CATEGORY_LABEL[c]} : p-valeurs des joueurs (${rows.filter((r) => r.t.packs >= MIN_PACKS).length} joueurs, ${MIN_PACKS} packs ou plus)`,
          rows.filter((r) => r.t.packs >= MIN_PACKS).map((r) => r.t.chi2.p),
        )
      );
    })
    .join('');
  const roundingRows = [...oddsChecked.entries()]
    .map(
      ([name, issues]) =>
        `<tr><th>${esc(name)}</th><td class="${issues.length ? 'warn' : 'ok'}">${
          issues.length
            ? issues
                .map((i) => `${i.rarity} affiché ${pct(i.shown, 4)}, tiré ${pct(i.drawn, 4)}`)
                .join(' ; ')
            : 'conforme'
        }</td></tr>`,
    )
    .join('');
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Audit des taux de drop</title><style>
:root{--bg:#120E1A;--panel:#1E1828;--ink:#EADFC8;--dim:#A79DB3;--ok:#3FB27F;--warn:#FFB000;--bad:#FF5C5C;--line:#2E2639;--acc:#4FE3D1}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:16px}h1,h2{font-family:Georgia,serif}h2{margin-top:40px;border-bottom:1px solid var(--line)}
table{border-collapse:collapse;width:100%;font-size:13px;margin:8px 0}th,td{padding:5px 7px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
small{color:var(--dim)}.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}.dim{color:var(--dim)}
tr.bad th,tr.warn th{font-weight:700}.scroll{overflow-x:auto}figure{margin:16px 0;background:var(--panel);padding:12px;border-radius:8px}
figcaption{font-weight:600;margin-bottom:6px}svg{width:100%;height:auto}.axis{stroke:var(--dim)}.tick{fill:var(--dim);font-size:11px}
.expected{stroke:var(--acc);stroke-width:2;fill:none}.band95{stroke:var(--ok);stroke-dasharray:4 3;fill:none}.band999{stroke:var(--bad);stroke-dasharray:2 4;fill:none}
.bar{fill:var(--dim)}.legend{font-size:12px;color:var(--dim)}.sw{display:inline-block;width:18px;height:0;border-top:2px solid;vertical-align:middle}
.sw.expected{border-color:var(--acc)}.sw.band95{border-color:var(--ok);border-top-style:dashed}.sw.band999{border-color:var(--bad);border-top-style:dotted}
.card{background:var(--panel);padding:12px 16px;border-radius:8px}</style></head><body><main>
<h1>Audit des taux de drop</h1>
<p class="card">Généré le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} sur <code>${esc(new URL(url).pathname.slice(1))}</code>, en lecture seule.
${evaluated.length.toLocaleString('fr-FR')} ouvertures. Comptes de l'équipe exclus des tests (${excludedStaff.length} : ${excludedStaff.map((u) => esc(u.username)).join(', ')}).
Taux attendus recalculés ouverture par ouverture avec les règles du serveur (garantie Boss reconstituée, garantie Hall of Fame de saison, repli des packs de set).
Changement des taux du pack classique détecté le ${cutover ? cutover.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '—'} (avant : taux par emplacement).
Seuil « anormal » : au moins ${MIN_PACKS} packs, hors de l'intervalle à 95 % (Hall of Fame, Boss ou mieux) ou χ² p &lt; 0,05 ; « statistiquement impossible » : p &lt; 0,001.</p>

<h2>Global, par type de pack</h2>
<p>Taux observé, et en petit le taux attendu (garanties comprises). Dernière colonne : p-valeur du χ².</p>
<div class="scroll"><table><tr><th>Type</th><th>Packs</th>${rarityHead}<th>p (χ²)</th></tr>${globalRows}</table></div>
<h3>Ouvertures à règle spéciale (hors tests)</h3>
<p>Ces règles changent volontairement la rareté : elles sont mesurées à part.</p>
<div class="scroll"><table><tr><th>Règle</th><th>Packs</th>${rarityHead}<th>p (χ²)</th></tr>${specialRows}</table></div>

<h2>Joueurs anormaux (${anomalies.length})</h2>
<div class="scroll"><table><tr><th>Joueur</th><th>Type</th><th>Packs</th><th>Cartes</th><th>HoF obs. / att.</th><th>IC 95 % HoF</th><th>p HoF</th><th>Boss+ obs. / att.</th><th>IC 95 % Boss+</th><th>p Boss+</th><th>p χ²</th><th>Classement</th></tr>
${
  anomalies.length
    ? playerRows
        .split('</tr>')
        .filter((row) => /class="(bad|warn)"/.test(row))
        .join('</tr>') + '</tr>'
    : '<tr><td colspan="12">Aucun.</td></tr>'
}</table></div>
<p>Avec moins de ${MIN_PACKS} packs : ${smallFlag} écart(s) sur ${smallTotal} lignes joueur × type ; avec ${MIN_PACKS} packs ou plus : ${bigFlag} sur ${bigTotal}. À 5 %, on attend environ ${Math.round(0.05 * 3 * (smallTotal + bigTotal) * 0.6)} faux positifs (3 tests par ligne, non indépendants).</p>

<h2>Comptes de l'équipe (hors tests globaux)</h2>
<p>Mêmes tests, à part : ces comptes reçoivent des packs et des réglages de test.</p>
<div class="scroll"><table><tr><th>Joueur</th><th>Type</th><th>Packs</th><th>Cartes</th><th>HoF obs. / att.</th><th>IC 95 % HoF</th><th>p HoF</th><th>Boss+ obs. / att.</th><th>IC 95 % Boss+</th><th>p Boss+</th><th>p χ²</th><th>Classement</th></tr>${staffTable}</table></div>

<h2>Distribution entre les joueurs</h2>
<p>Chaque point est un joueur. Si les taux sont justes, 95 % des points tombent entre les tirets verts et presque tous entre les pointillés rouges, quel que soit le nombre de packs.</p>
${charts}

<h2>Contrôles</h2>
<div class="scroll"><table>
<tr><th>Garantie Boss (pack classique)</th><td>${checks.pityViolations.length ? `<span class="bad">${checks.pityViolations.length} pack(s) à 10 sans Boss ou mieux</span>` : '<span class="ok">aucun pack à 10 packs sans Boss qui en manque</span>'} ;
compteur reconstitué différent du compteur en base : ${
    checks.pityMismatch.length
      ? `<span class="warn">${checks.pityMismatch.length} compte(s)</span> (${checks.pityMismatch
          .slice(0, 8)
          .map((m) => `${esc(m.user)} ${m.reconstructed}≠${m.stored}`)
          .join(', ')})`
      : '<span class="ok">aucun</span>'
  }</td></tr>
<tr><th>Garantie Hall of Fame (saison)</th><td>${checks.seasonGuarantee.length ? `<span class="bad">${checks.seasonGuarantee.length} pack(s) garantis sans Hall of Fame</span>` : '<span class="ok">toujours respectée</span>'}</td></tr>
<tr><th>Recalcul du catalogue</th><td>${changed.reduce((a, r) => a + r.n, 0).toLocaleString('fr-FR')} cartes tirées sur ${total_classic_cards.toLocaleString('fr-FR')} n'ont plus la rareté du tirage ; ${missing_cards} n'existent plus (éditions fusionnées).<br><small>${changed
    .slice(0, 8)
    .map((r) => `${r.tiree} → ${r.actuelle} : ${r.n}`)
    .join(' · ')}</small></td></tr>
<tr><th>Packs jamais révélés (plus d'un jour)</th><td>${unrevealed.length ? unrevealed.map((u) => `${esc(u.username)} ${u.n}`).join(', ') : '<span class="ok">aucun</span>'}</td></tr>
<tr><th>Packs de set sans une rareté (repli silencieux)</th><td>${shopFallback.filter((s) => s.ouvertures > 0).length} pack(s) ouverts concernés sur ${shopFallback.length} :<br><small>${shopFallback
    .filter((s) => s.ouvertures > 0)
    .slice(0, 20)
    .map((s) => `${esc(s.code)} (manque ${s.manque}, ${s.ouvertures} ouv.)`)
    .join(' · ')}</small></td></tr>
</table></div>
<h3>Arrondis des taux (rollRarity, dix-millièmes)</h3>
<div class="scroll"><table>${roundingRows}</table></div>

<h2>Par jour</h2>
<div class="scroll"><table><tr><th>Jour</th><th>Type</th><th>Packs</th><th>HoF obs. / att.</th><th>Boss+ obs. / att.</th><th>p (χ²)</th></tr>${dayRows}</table></div>

<h2>Tous les joueurs</h2>
<div class="scroll"><table><tr><th>Joueur</th><th>Type</th><th>Packs</th><th>Cartes</th><th>HoF obs. / att.</th><th>IC 95 % HoF</th><th>p HoF</th><th>Boss+ obs. / att.</th><th>IC 95 % Boss+</th><th>p Boss+</th><th>p χ²</th><th>Classement</th></tr>${playerRows}</table></div>
<p class="dim">CSV : joueurs.csv, global.csv, jours.csv dans le même dossier.</p>
</main></body></html>`;
  writeFileSync(join(outDir, 'rapport.html'), html);
  console.log(`Rapport : ${join(outDir, 'rapport.html')}`);
  console.log(
    `${players.length} lignes joueur × type, ${anomalies.length} anormales (${anomalies.filter((a) => a.cls === 'statistiquement impossible').length} « impossibles »).`,
  );
  for (const r of staffRows.filter((x) => x.cls !== 'normal' && x.cls !== 'échantillon trop petit'))
    console.log(
      `équipe ${r.user.username} ${r.category} ${r.t.packs} packs HoF ${r.t.hof.k}/${(r.t.hof.p * r.t.cards).toFixed(1)} p=${fmtP(r.t.hof.pValue)} Boss+ ${r.t.bossPlus.k}/${(r.t.bossPlus.p * r.t.cards).toFixed(1)} p=${fmtP(r.t.bossPlus.pValue)} χ² p=${fmtP(r.t.chi2.p)} → ${r.cls}`,
    );
  console.log(
    `jours à χ² p < 0,001 : ${
      days
        .filter((d) => d.t.chi2.p < 0.001)
        .map((d) => `${d.day} ${d.category}`)
        .join(', ') || 'aucun'
    } (sur ${days.length})`,
  );
  for (const { c, t } of globals)
    console.log(
      `${c.padEnd(11)} ${String(t.packs).padStart(6)} packs  HoF ${t.hof.k}/${(t.hof.p * t.cards).toFixed(1)}  Boss+ ${t.bossPlus.k}/${(t.bossPlus.p * t.cards).toFixed(1)}  χ² p=${fmtP(t.chi2.p)}`,
    );
  await pool.end();
}

await main();

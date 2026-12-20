import type { Pool, PoolClient } from 'pg';

/**
 * Synchro de nuit de la bêta séparée (13/12, docs/plan-beta-separee.md), en sens unique.
 *
 * `deploy/beta-sync.sh` restaure une copie de la base du jeu dans `pixpedia_next`, applique les
 * migrations du code de la bêta, puis appelle `keepBetaData` : les données **propres à la bêta**
 * (saisons ouvertes en bêta et leur progression, sessions de la bêta) sont recopiées de l'ancienne
 * base bêta dans la nouvelle. Tout le reste vient du jeu. La base du jeu n'est jamais modifiée.
 *
 * Numérotation : sur la bêta, chaque compteur (`serial`) repart au-dessus de `BETA_ID_BASE`. Les
 * lignes créées sur la bêta ne croisent donc jamais celles du jeu à la recopie.
 */
export const BETA_ID_BASE = 1_000_000_000;

/** Saisons de test de la bêta (copies d'une saison du jeu ouverte en bêta). */
const BETA_SEASONS = `(select id from seasons where beta_of_id is not null)`;
const BETA_SEASON_CODES = `(select code from seasons where beta_of_id is not null)`;

/**
 * Lignes gardées d'une synchro à l'autre, dans l'ordre des clés étrangères. `where` s'applique à
 * l'ancienne base bêta. Les lignes d'un joueur supprimé du jeu ne sont pas recopiées.
 */
export const BETA_KEEP: readonly { table: string; where: string }[] = [
  // Connexions faites sur la bêta (celles du jeu sont effacées : autre cookie).
  { table: 'sessions', where: 'true' },
  { table: 'seasons', where: 'beta_of_id is not null' },
  // Saison choisie par chaque testeur (copie de test) : propre à la bêta.
  { table: 'beta_season_choices', where: 'true' },
  { table: 'economy_config', where: `season_id in ${BETA_SEASONS}` },
  { table: 'economy_config_history', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_cards', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_factions', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_fronts', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_announcements', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_approvals', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_awards', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_packs_daily', where: `season_id in ${BETA_SEASONS}` },
  { table: 'season_tier_claims', where: `season_id in ${BETA_SEASONS}` },
  { table: 'pix_items', where: `season_id in ${BETA_SEASONS}` },
  { table: 'user_seasons', where: `season_id in ${BETA_SEASONS}` },
  { table: 'user_factions', where: `season_id in ${BETA_SEASONS}` },
  { table: 'faction_points', where: `season_id in ${BETA_SEASONS}` },
  { table: 'user_quests', where: `season_id in ${BETA_SEASONS}` },
  { table: 'user_cosmetics', where: `season_id in ${BETA_SEASONS}` },
  { table: 'user_cards', where: `season_id in ${BETA_SEASONS}` },
  {
    table: 'user_card_editions',
    where: `user_card_id in (select id from user_cards where season_id in ${BETA_SEASONS})`,
  },
  {
    table: 'user_card_display',
    // Clé (joueur, jeu) : si le jeu a déjà un choix pour ce jeu, il l'emporte.
    where: `preferred_copy_id in (select id from user_cards where season_id in ${BETA_SEASONS})`,
  },
  // Packs de saison bêta ouverts mais pas encore révélés (la saison est notée sur chaque carte).
  {
    table: 'pack_openings',
    where: `(cards->0->>'seasonId')::int in ${BETA_SEASONS}`,
  },
  {
    table: 'pack_draw_log',
    where: `opening_id in (select id from pack_openings where (cards->0->>'seasonId')::int in ${BETA_SEASONS})`,
  },
  { table: 'duels', where: `season_id in ${BETA_SEASONS}` },
  {
    table: 'duel_turns',
    where: `duel_id in (select id from duels where season_id in ${BETA_SEASONS})`,
  },
  {
    table: 'duel_challenges',
    where: `duel_id in (select id from duels where season_id in ${BETA_SEASONS})`,
  },
  // `duel_ratings.season_key` = id de saison ; `forge_log.season_key` = code de saison.
  { table: 'duel_ratings', where: `season_key in ${BETA_SEASONS}` },
  { table: 'forge_log', where: `season_key in ${BETA_SEASON_CODES}` },
];

/**
 * Tables qui ont une colonne de saison mais viennent toujours du jeu (jamais propres à la bêta).
 * Avec `BETA_KEEP`, elles doivent couvrir toutes les colonnes de saison du schéma (test).
 */
export const BETA_GAME_ONLY_SEASON_TABLES: readonly string[] = ['discord_accounts', 'ui_themes'];

/** Tables effacées dans la nouvelle base avant recopie (copiées du jeu, inutiles sur la bêta). */
export const BETA_CLEARED = [
  'sessions',
  'admin_sessions',
  // Téléphones des joueurs : la bêta n'envoie jamais de notification.
  'push_subscriptions',
] as const;

/**
 * Recopiées d'une saison du jeu dans sa copie de test, à la création de la copie : le contenu
 * (set, factions, fronts, réglages) et la progression déjà faite (pour finir une saison passée).
 */
export const BETA_COPY_TABLES = [
  'season_cards',
  'season_factions',
  'season_fronts',
  'economy_config',
  'user_seasons',
  'user_cards',
  'user_factions',
  'faction_points',
  'season_tier_claims',
  'user_quests',
] as const;

/** Colonnes de la copie de test qui ne reprennent pas la saison d'origine. */
const COPY_OVERRIDES: Record<string, string> = {
  code: `o.code || '-beta'`,
  name: `o.name || ' (bêta)'`,
  status: `'active'`,
  starts_at: 'now()',
  play_ends_at: 'null',
  ends_at: 'null',
  created_at: 'now()',
  beta_opened_at: 'null',
  beta_of_id: 'o.id',
  requires_beta_reset: 'false',
  beta_reset_at: 'null',
  extended_days: '0',
};

/**
 * Crée la copie de test (« S2-beta ») de chaque saison ouverte en bêta sur le jeu qui n'en a pas
 * encore. À lancer sur la nouvelle base, après `keepBetaData` (les copies déjà faites sont gardées
 * avec leur progression). La copie joue tout de suite, sans date de fin. Renvoie les codes créés.
 */
export async function createBetaSeasonCopies(
  nextPool: Pool,
  log: (msg: string) => void = console.log,
): Promise<string[]> {
  const db = await nextPool.connect();
  try {
    const { rows: guard } = await db.query<{ db: string }>(`select current_database() as db`);
    if (!guard[0]!.db.endsWith('_next'))
      throw new Error(`base cible refusée : ${guard[0]!.db} (attendu : …_next)`);
    await db.query('begin');
    const { rows: todo } = await db.query<{ id: number; code: string }>(
      `select o.id, o.code from seasons o
       where o.beta_opened_at is not null and o.beta_of_id is null
         and not exists (select 1 from seasons c where c.beta_of_id = o.id)
       order by o.id`,
    );
    const seasonCols = (await serialFree(db, 'seasons')).filter((c) => c !== 'id');
    const created: string[] = [];
    for (const orig of todo) {
      const select = seasonCols.map((c) => COPY_OVERRIDES[c] ?? `o.${ident(c)}`).join(', ');
      const { rows } = await db.query<{ id: number; code: string }>(
        `insert into seasons (${seasonCols.map(ident).join(', ')})
         select ${select} from seasons o where o.id = $1 returning id, code`,
        [orig.id],
      );
      const copy = rows[0]!;
      for (const table of BETA_COPY_TABLES) {
        const cols = await serialFree(db, table);
        const pick = cols.map((c) => (c === 'season_id' ? '$2::int' : ident(c))).join(', ');
        await db.query(
          `insert into ${ident(table)} (${cols.map(ident).join(', ')})
           select ${pick} from ${ident(table)} where season_id = $1`,
          [orig.id, copy.id],
        );
      }
      created.push(copy.code);
    }
    await db.query('commit');
    if (created.length) log(`[beta-sync] copies de test créées : ${created.join(', ')}`);
    return created;
  } catch (err) {
    await db.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    db.release();
  }
}

/** Colonnes d'une table, sans celles numérotées par un compteur (`serial`). */
async function serialFree(client: PoolClient, table: string): Promise<string[]> {
  const { rows } = await client.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'
       and coalesce(column_default, '') not like 'nextval(%'
     order by ordinal_position`,
    [table],
  );
  if (!rows.length) throw new Error(`table absente : ${table}`);
  return rows.map((r) => r.column_name);
}

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`nom de table refusé : ${name}`);
  return `"${name}"`;
};

async function columnsOf(client: PoolClient, table: string): Promise<string[]> {
  const { rows } = await client.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'
     order by ordinal_position`,
    [table],
  );
  return rows.map((r) => r.column_name);
}

export interface BetaKeepReport {
  kept: Record<string, number>;
  dropped: Record<string, number>;
  sequences: number;
}

/**
 * Recopie les données propres à la bêta de `oldPool` (base bêta en service) vers `nextPool`
 * (copie du jeu toute neuve, déjà migrée), puis cale les compteurs au-dessus de `BETA_ID_BASE`.
 * Tout se fait dans une transaction sur la nouvelle base : en cas d'erreur, rien n'est gardé et
 * l'ancienne base reste en service.
 */
export async function keepBetaData(
  oldPool: Pool,
  nextPool: Pool,
  log: (msg: string) => void = console.log,
): Promise<BetaKeepReport> {
  const report: BetaKeepReport = { kept: {}, dropped: {}, sequences: 0 };
  const source = await oldPool.connect();
  const target = await nextPool.connect();
  try {
    // Garde-fou : jamais une base du jeu comme cible (la copie du jeu n'a pas encore de bêta).
    const { rows: guard } = await target.query<{ db: string }>(`select current_database() as db`);
    if (!guard[0]!.db.endsWith('_next'))
      throw new Error(`base cible refusée : ${guard[0]!.db} (attendu : …_next)`);

    // Le jeu ne doit jamais avoir atteint la plage de la bêta.
    const seqs = await sequencesOf(target);
    for (const s of seqs) {
      const { rows } = await target.query<{ max: string | null }>(
        `select max(${ident(s.column)})::text as max from ${ident(s.table)}`,
      );
      if (rows[0]!.max && BigInt(rows[0]!.max) >= BigInt(BETA_ID_BASE))
        throw new Error(`${s.table}.${s.column} du jeu dépasse ${BETA_ID_BASE}`);
    }

    await target.query('begin');
    for (const t of BETA_CLEARED) await target.query(`delete from ${ident(t)}`);

    const hasOldSeasonsColumn = await source.query(
      `select 1 from information_schema.columns where table_name = 'seasons' and column_name = 'beta_of_id'`,
    );
    for (const rule of BETA_KEEP) {
      if (!hasOldSeasonsColumn.rowCount && rule.table !== 'sessions') continue;
      const cols = await columnsOf(target, rule.table);
      if (!cols.length) throw new Error(`table absente de la nouvelle base : ${rule.table}`);
      const list = cols.map(ident).join(', ');
      const { rows } = await source.query(
        `select row_to_json(t) as r from (select ${list} from ${ident(rule.table)} where ${rule.where}) t`,
      );
      let kept = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows.slice(i, i + 500).map((x: { r: unknown }) => x.r);
        // Lignes d'un joueur effacé du jeu : abandonnées (pas d'orphelin).
        const userFilter = cols.includes('user_id')
          ? `where exists (select 1 from users u where u.id = r.user_id)`
          : '';
        const res = await target.query(
          `insert into ${ident(rule.table)} (${list})
           select ${list} from json_populate_recordset(null::${ident(rule.table)}, $1::json) r
           ${userFilter}
           on conflict do nothing`,
          [JSON.stringify(batch)],
        );
        kept += res.rowCount ?? 0;
      }
      report.kept[rule.table] = kept;
      if (kept < rows.length) report.dropped[rule.table] = rows.length - kept;
    }

    // Session de la bêta d'un compte dont le mot de passe a changé sur le jeu (réinitialisation =
    // toutes les sessions révoquées) : abandonnée, comme sur le jeu.
    const { rows: creds } = await source.query<{ id: number; h: string }>(
      `select u.id, u.password_hash as h from users u where exists (select 1 from sessions s where s.user_id = u.id)`,
    );
    if (creds.length) {
      const revoked = await target.query(
        `delete from sessions s using json_to_recordset($1::json) as o(id int, h text), users u
         where s.user_id = o.id and u.id = o.id and u.password_hash is distinct from o.h`,
        [JSON.stringify(creds)],
      );
      if (revoked.rowCount) {
        report.kept.sessions = (report.kept.sessions ?? 0) - revoked.rowCount;
        report.dropped.sessions = (report.dropped.sessions ?? 0) + revoked.rowCount;
      }
    }

    // Testeurs (décision du 20/12, remplace celle du 13/12) : `users.beta_tester` vient tel quel du
    // jeu. Seuls les joueurs cochés au dashboard et les admins entrent sur la bêta (`canEnterEnv`).

    // Compteurs : au-dessus de la plage de la bêta (ou après la plus grande ligne gardée).
    for (const s of seqs) {
      await target.query(
        `select setval($1, greatest($2::bigint, coalesce((select max(${ident(s.column)}) from ${ident(s.table)}), 0)::bigint))`,
        [s.sequence, BETA_ID_BASE],
      );
      report.sequences++;
    }
    await target.query('commit');
    log(
      `[beta-sync] gardé : ${
        Object.entries(report.kept)
          .filter(([, n]) => n)
          .map(([t, n]) => `${t} ${n}`)
          .join(', ') || 'rien'
      } ; ${report.sequences} compteurs calés`,
    );
    return report;
  } catch (err) {
    await target.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    source.release();
    target.release();
  }
}

async function sequencesOf(client: PoolClient) {
  const { rows } = await client.query<{ table: string; column: string; sequence: string }>(
    `select c.table_name as table, c.column_name as column,
            pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) as sequence
     from information_schema.columns c
     join information_schema.tables t
       on t.table_name = c.table_name and t.table_schema = c.table_schema and t.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_default like 'nextval(%'`,
  );
  return rows.filter((r) => r.sequence);
}

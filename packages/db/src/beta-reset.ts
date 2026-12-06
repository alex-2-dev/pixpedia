import { sql } from 'drizzle-orm';
import type { Db } from './client';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Remise à zéro de la bêta (spec §26.13, décision du 14/10) : une seule fois, entre S0 et S1,
 * pour que tout le monde parte du même point. En une transaction, tables verrouillées.
 *
 * Remis à zéro : collection (toutes éditions), éclats, jetons, Pixels, packs en stock,
 * garanties et compteurs, passe, missions, quêtes et XP de compte, succès, forge, liste de souhaits, Elo et decks,
 * pronostics et participations aux événements, factions, codex, points et coffres des clans.
 * Gardé : le compte, les liaisons Discord et Twitch, les préférences, amis et blocages, les clans
 * et leurs membres, les sanctions, les parrainages ; et, si `keepS0Cosmetics`, la carte de
 * testeur, le titre et le thème de la S0 (purement cosmétiques).
 */
export interface BetaResetAccount {
  userId: number;
  username: string;
  copies: number;
  shards: number;
  boundShards: number;
  coins: number;
  packs: number;
  seasonXp: number;
  achievements: number;
  elo: number | null;
}

export interface BetaResetReport {
  season: string;
  accounts: BetaResetAccount[];
  totals: Record<string, number>;
  applied: boolean;
}

/** Tables vidées, dans un ordre qui respecte les clés étrangères. */
/**
 * Tables vidées par la remise à zéro. JAMAIS les paiements (`payments`, `stripe_events`,
 * `payment_attempts`), le solde d'Octets ni les objets achetés en Octets : c'est de l'argent
 * réel (chantier B, test `beta-reset.int.test.ts`).
 */
export const BETA_RESET_TABLES = [
  'trades',
  'gifts',
  'market_listings',
  'profile_showcase',
  'user_card_display',
  'user_card_looks',
  'user_edition_unlocks',
  'wishlist',
  'forge_log',
  'recycle_requests',
  'recycle_weekly',
  'shop_weekly',
  'daily_logins',
  'pack_openings',
  'drop_events',
  'activity_reactions',
  'activity',
  'season_packs_daily',
  'season_tier_claims',
  'pixel_weekly',
  'user_seasons',
  'user_missions',
  'user_quests',
  'user_achievements',
  'user_rewards',
  'duel_challenges',
  'duels',
  'duel_ratings',
  'decks',
  'event_predictions',
  'event_participants',
  'user_event_cards',
  'faction_points',
  'user_factions',
  'clan_contributions',
  'clan_chests',
  'clan_objectives',
  'notifications',
  'ad_rewards',
  'user_cards',
] as const;

export class BetaResetError extends Error {}

/** Saison qui attend la remise à zéro (`requires_beta_reset` et pas encore faite). */
async function pendingSeason(db: Db | Tx) {
  const { rows } = await db.execute<{ id: number; code: string }>(sql`
    select id, code from seasons where requires_beta_reset and beta_reset_at is null
    order by starts_at limit 1
  `);
  return rows[0] ?? null;
}

async function accounts(db: Db | Tx): Promise<BetaResetAccount[]> {
  const { rows } = await db.execute<{
    id: number;
    username: string;
    copies: number;
    shards: number;
    bound_shards: number;
    coins: number;
    packs: number;
    season_xp: number;
    achievements: number;
    elo: number | null;
  }>(sql`
    select u.id, u.username, u.shards, u.bound_shards, u.coins,
      u.packs_available + u.combat_packs + u.clan_packs + u.referral_packs + u.welcome_packs as packs,
      coalesce((select sum(quantity) from user_cards c where c.user_id = u.id), 0)::int as copies,
      coalesce((select sum(xp) from user_seasons s where s.user_id = u.id), 0)::int as season_xp,
      (select count(*) from user_achievements a where a.user_id = u.id)::int as achievements,
      (select max(rating) from duel_ratings r where r.user_id = u.id)::int as elo
    from users u order by u.id
  `);
  return rows.map((r) => ({
    userId: Number(r.id),
    username: r.username,
    copies: Number(r.copies),
    shards: Number(r.shards),
    boundShards: Number(r.bound_shards),
    coins: Number(r.coins),
    packs: Number(r.packs),
    seasonXp: Number(r.season_xp),
    achievements: Number(r.achievements),
    elo: r.elo === null ? null : Number(r.elo),
  }));
}

function totalsOf(list: BetaResetAccount[]) {
  const sum = (k: keyof BetaResetAccount) => list.reduce((n, a) => n + Number(a[k] ?? 0), 0);
  return {
    accounts: list.length,
    copies: sum('copies'),
    shards: sum('shards'),
    boundShards: sum('boundShards'),
    coins: sum('coins'),
    packs: sum('packs'),
    seasonXp: sum('seasonXp'),
    achievements: sum('achievements'),
  };
}

export async function betaReset(
  db: Db,
  o: {
    now: Date;
    dryRun: boolean;
    keepS0Cosmetics: boolean;
    /** Admin qui lance (journal) ; `null` = commande sur le serveur. */
    adminId: number | null;
    /** Packs offerts au départ, comme un nouveau compte. */
    startPacks?: number;
  },
): Promise<BetaResetReport> {
  const season = await pendingSeason(db);
  if (!season) throw new BetaResetError('Aucune saison n’attend la remise à zéro (déjà faite ?).');
  if (o.dryRun) {
    const list = await accounts(db);
    return { season: season.code, accounts: list, totals: totalsOf(list), applied: false };
  }
  // Le jeu passe en maintenance pendant l'opération (bandeau), puis revient comme avant.
  const { rows: prev } = await db.execute<{ value: unknown }>(
    sql`select value from site_settings where key = 'maintenance'`,
  );
  const setMaintenance = (value: unknown) =>
    db.execute(sql`
      insert into site_settings (key, value, updated_by, updated_at)
      values ('maintenance', ${JSON.stringify(value)}::jsonb, ${o.adminId}, now())
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `);
  await setMaintenance({
    enabled: true,
    message: 'Remise à zéro de la bêta en cours : le jeu revient dans quelques minutes.',
  });
  try {
    return await run();
  } finally {
    if (prev[0]) await setMaintenance(prev[0].value);
    else await db.execute(sql`delete from site_settings where key = 'maintenance'`);
  }

  async function run(): Promise<BetaResetReport> {
    return db.transaction(async (tx) => {
      // Personne ne joue pendant l'opération : verrou sur les comptes et la collection.
      await tx.execute(sql`lock table users, user_cards in exclusive mode`);
      const again = await pendingSeason(tx);
      if (!again) throw new BetaResetError('Remise à zéro déjà faite.');
      const list = await accounts(tx);

      // Journal des monnaies : chaque solde non nul repart à zéro.
      await tx.execute(sql`
      insert into currency_ledger (user_id, currency, delta, reason, created_at)
      select id, 'shards', -shards, 'beta_reset', ${o.now.toISOString()}::timestamptz from users where shards <> 0
      union all
      select id, 'bound_shards', -bound_shards, 'beta_reset', ${o.now.toISOString()}::timestamptz from users where bound_shards <> 0
      union all
      select id, 'coins', -coins, 'beta_reset', ${o.now.toISOString()}::timestamptz from users where coins <> 0
    `);
      for (const table of BETA_RESET_TABLES) {
        await tx.execute(sql.raw(`delete from ${table}`));
      }
      // Cosmétiques et titres : ceux de la S0 restent (merci aux testeurs) si demandé.
      const { rows: s0 } = await tx.execute<{ id: number; theme_slug: string }>(
        sql`select id, theme_slug from seasons where code = 'S0'`,
      );
      const keep = o.keepS0Cosmetics && s0[0];
      // Les objets achetés en Octets (`shop:…`) ne sont jamais repris : c'est de l'argent réel.
      await tx.execute(
        keep
          ? sql`delete from user_cosmetics where season_id is distinct from ${s0[0]!.id} and cosmetic_ref not like 'shop:%'`
          : sql`delete from user_cosmetics where cosmetic_ref not like 'shop:%'`,
      );
      await tx.execute(
        keep
          ? sql`delete from user_ui_themes where theme_slug <> ${s0[0]!.theme_slug}`
          : sql`delete from user_ui_themes`,
      );
      await tx.execute(
        keep
          ? sql`delete from season_awards where season_id <> ${s0[0]!.id}`
          : sql`delete from season_awards`,
      );
      await tx.execute(sql`
      -- Jamais les Octets ni les données de paiement (argent réel, chantier B).
      update users set
        shards = 0, bound_shards = 0, coins = 0,
        packs_available = ${o.startPacks ?? 10}, packs_updated_at = ${o.now}, pity_counter = 0,
        combat_packs = 0, clan_packs = 0, referral_packs = 0, welcome_packs = 0,
        first_hof_seen_at = null, tutorial_duel_done_at = null, tutorial_duel_step = 0,
        account_xp = 0
    `);
      await tx.execute(sql`update seasons set beta_reset_at = ${o.now} where id = ${again.id}`);
      const totals = totalsOf(list);
      await tx.execute(sql`
      insert into moderation_log (admin_id, action, target_type, target_id, details, created_at)
      values (${o.adminId}, 'beta_reset', 'season', ${again.code},
        ${JSON.stringify({ totals, keepS0Cosmetics: o.keepS0Cosmetics })}::jsonb, ${o.now})
    `);
      return { season: again.code, accounts: list, totals, applied: true };
    });
  }
}

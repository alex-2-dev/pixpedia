import { sql } from 'drizzle-orm';
import { botConfigured, type Db } from '@pixpedia/db';

/** Au plus 10 annonces par passage (limite des webhooks Discord : 30 par minute). */
const BATCH = 10;

/**
 * Annonce des Hall of Fame dans le salon #drops du Discord (§25.3, événement `card_drop_hof`) :
 * « pseudo a tiré Jeu », avec la mention du compte Discord lié s'il y en a un. Les joueurs qui
 * masquent leur activité ne sont pas annoncés. Seuls les tirages de la dernière heure partent
 * (pas de rattrapage d'un historique quand le webhook est branché).
 */
export async function announceDrops(
  db: Db,
  env: NodeJS.ProcessEnv,
  opts: { dryRun?: boolean; fetch?: typeof fetch; now?: Date } = {},
) {
  const url = env.DISCORD_DROPS_WEBHOOK;
  // Bot branché : il annonce lui-même les drops (webhooks signés), pas de doublon ici.
  if (!url || botConfigured(env)) return 'skipped' as const;
  const now = opts.now ?? new Date();
  const { rows } = await db.execute<{
    id: number;
    username: string;
    name: string;
    discord_id: string | null;
    hidden: boolean;
  }>(sql`
    select e.id, u.username, g.name, l.discord_id,
           coalesce(p.hide_activity, false) as hidden
    from drop_events e
    join users u on u.id = e.user_id
    join cards c on c.id = e.card_id join games g on g.id = c.game_id
    left join discord_links l on l.user_id = e.user_id
    left join user_profiles p on p.user_id = e.user_id
    where e.kind = 'card_drop_hof' and e.announced_at is null
      and e.created_at > ${new Date(now.getTime() - 3_600_000)}
    order by e.id limit ${BATCH}
  `);
  if (opts.dryRun) return { pending: rows.length };
  const fetcher = opts.fetch ?? fetch;
  let sent = 0;
  for (const r of rows) {
    if (!r.hidden) {
      const who = r.discord_id ? `<@${r.discord_id}> (${r.username})` : `**${r.username}**`;
      const res = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          content: `🏆 ${who} a tiré **${r.name}** en Hall of Fame !`,
          // Seule la personne liée est mentionnée ; jamais @everyone ni un rôle.
          allowed_mentions: { users: r.discord_id ? [r.discord_id] : [] },
        }),
      });
      // Échec (Discord indisponible, limite atteinte) : réessayé au prochain passage.
      if (!res.ok) break;
      sent++;
    }
    await db.execute(sql`update drop_events set announced_at = ${now} where id = ${r.id}`);
  }
  return { sent, seen: rows.length };
}

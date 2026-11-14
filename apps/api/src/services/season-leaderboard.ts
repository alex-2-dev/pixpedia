import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import { leaderboardEligible, rankFinishers, type EconomyConfig } from '@pixpedia/shared';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface LeaderboardEntry {
  userId: number;
  username: string;
  completedAt: Date;
  passTier: number;
  accountCreatedAt: Date;
  rank: number;
}

/**
 * Classement des plus rapides à finir le set (spec §26.3 bis), calculé à la demande : comptes
 * créés avant la saison (si `season.leaderboard` l'exige), email vérifié, pas sanctionnés ; égalité à la seconde départagée par le
 * passe puis l'ancienneté (shared `rankFinishers`). `participants` : base des rangs en %.
 */
export async function seasonLeaderboard(
  db: Db | Tx,
  seasonId: number,
  rule: EconomyConfig['season.leaderboard'],
): Promise<{ entries: LeaderboardEntry[]; participants: number }> {
  const { rows } = await db.execute<{
    user_id: number;
    username: string;
    completed_at: Date;
    tier: number;
    created_at: Date;
    verified: boolean;
    sanctioned: boolean;
    starts_at: Date;
  }>(sql`
    select us.user_id, u.username, us.completed_at, us.tier, u.created_at,
           u.email_verified_at is not null as verified, -- Retirés du classement : sanctionnés, bannis, et comptes liés autres que le principal (§25.3.1).
           (u.sanctioned_at is not null or u.banned_at is not null
            or exists (select 1 from discord_links l where l.user_id = u.id and not l.is_primary)) as sanctioned,
           s.starts_at
    from user_seasons us join users u on u.id = us.user_id join seasons s on s.id = us.season_id
    where us.season_id = ${seasonId} and us.completed_at is not null
  `);
  const eligible = rows.filter((r) =>
    leaderboardEligible(
      {
        createdAt: new Date(r.created_at),
        emailVerified: r.verified,
        sanctioned: r.sanctioned,
      },
      new Date(r.starts_at),
      rule,
    ),
  );
  const ranked = rankFinishers(
    eligible.map((r) => ({
      userId: r.user_id,
      username: r.username,
      completedAt: new Date(r.completed_at),
      passTier: r.tier,
      accountCreatedAt: new Date(r.created_at),
    })),
  );
  const { rows: count } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from user_seasons
    where season_id = ${seasonId} and participant_number is not null
  `);
  return { entries: ranked, participants: count[0]?.n ?? 0 };
}

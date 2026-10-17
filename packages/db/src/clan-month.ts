import { eq, sql } from 'drizzle-orm';
import { addParisDays, clanScore, monthOf, parisDayKey } from '@pixpedia/shared';
import type { Db } from './client';
import { clanMembers, userCosmetics } from './schema';
import type { Settings } from './settings';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;
const config = async (settings: Settings) => (await settings.economy(null)).clans;

/** Classement du mois (heure de Paris) : objectifs remplis et taille du codex de clan. */
export async function clanRanking(db: Exec, settings: Settings, month: string) {
  const cfg = await config(settings);
  const { rows } = await db.execute<{
    id: number;
    name: string;
    tag: string;
    emblem: string;
    emblem_color: string;
    members: number;
    objectives: number;
    codex: number;
  }>(sql`
    select c.id, c.name, c.tag, c.emblem, c.emblem_color,
      (select count(*)::int from clan_members m where m.clan_id = c.id) as members,
      (select count(*)::int from clan_objectives o where o.clan_id = c.id
         and o.completed_at is not null and left(o.week, 7) = ${month}) as objectives,
      (select count(distinct uc.card_id)::int from user_cards uc join clan_members m on m.user_id = uc.user_id
         where m.clan_id = c.id and uc.season_id is null) as codex
    from clans c
  `);
  return rows
    .map((r) => ({
      name: r.name,
      tag: r.tag,
      emblem: r.emblem,
      emblemColor: r.emblem_color,
      members: r.members,
      objectives: r.objectives,
      codex: r.codex,
      score: clanScore(cfg, r.objectives, r.codex),
      ranked: r.members >= cfg.rankedMinMembers,
      id: r.id,
    }))
    .sort((a, b) => Number(b.ranked) - Number(a.ranked) || b.score - a.score)
    .map((r, i) => ({ ...r, rank: r.ranked ? i + 1 : null }));
}

/**
 * Récompenses du mois écoulé (job `clan-month`, le 1er) : cosmétiques seulement, aux membres
 * des clans classés. Idempotent : les cosmétiques ont une référence par mois.
 */
export async function grantClanMonth(db: Db, settings: Settings, now: Date, dryRun = false) {
  const cfg = await config(settings);
  const month = monthOf(parisDayKey(addParisDays(now, -1)));
  const ranking = await clanRanking(db, settings, month);
  const granted: { tag: string; rank: number; members: number }[] = [];
  for (const reward of cfg.monthlyRewards) {
    const clan = ranking.find((r) => r.rank === reward.rank);
    if (!clan) continue;
    const list = await db
      .select({ userId: clanMembers.userId })
      .from(clanMembers)
      .where(eq(clanMembers.clanId, clan.id));
    granted.push({ tag: clan.tag, rank: reward.rank, members: list.length });
    if (dryRun) continue;
    for (const { userId } of list) {
      const refs = reward.cosmetics.map((kind) => ({
        ref: `clan:${month}:${kind}:${reward.rank}`,
        kind,
      }));
      if (reward.title) refs.push({ ref: `clan:${month}:title:${reward.rank}`, kind: 'title' });
      for (const r of refs) {
        await db
          .insert(userCosmetics)
          .values({ userId, cosmeticRef: r.ref, kind: r.kind, obtainedAt: now })
          .onConflictDoNothing();
      }
    }
  }
  return { month, granted };
}

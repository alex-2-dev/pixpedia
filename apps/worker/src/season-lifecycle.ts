import { and, eq, isNull, sql } from 'drizzle-orm';
import { seasonAwards, seasons, userSeasons, type Db, type Settings } from '@pixpedia/db';
import { leaderboardEligible, rankFinishers, rankReward, seasonTitle } from '@pixpedia/shared';

/**
 * Vie d'une saison (spec §26.3, §26.3 bis, §26.3 ter), un seul job (`season-lifecycle`) :
 * - programmée → en cours à son début ;
 * - fin des packs de saison → transition : récompenses de classement **calculées** (en attente
 *   de vérification du top 100, `pnpm worker:season awards S0 --grant` pour les verser) ;
 * - fin de la saison → terminée : le thème d'interface est gardé par les participants.
 * Une saison sans date de fin reste en cours.
 */
export async function runSeasonLifecycle(
  db: Db,
  settings: Settings,
  now: Date,
  opts: { dryRun: boolean; log: (m: string) => void },
): Promise<Record<string, unknown>> {
  const report: Record<string, unknown> = {};
  const all = await db.select().from(seasons);
  for (const s of all) {
    if (s.status === 'scheduled' && s.startsAt <= now && (!s.endsAt || s.endsAt > now)) {
      opts.log(`[saisons] ${s.code} : en cours.`);
      if (!opts.dryRun)
        await db.update(seasons).set({ status: 'active' }).where(eq(seasons.id, s.id));
      report[s.code] = 'active';
    }
    if (
      (s.status === 'scheduled' || s.status === 'active') &&
      s.playEndsAt &&
      s.playEndsAt <= now
    ) {
      opts.log(`[saisons] ${s.code} : fin des packs, classement calculé.`);
      if (!opts.dryRun) {
        await computeSeasonAwards(db, settings, s.code);
        await db.update(seasons).set({ status: 'transition' }).where(eq(seasons.id, s.id));
      }
      report[s.code] = 'transition';
    }
    if (s.status !== 'ended' && s.endsAt && s.endsAt <= now) {
      opts.log(`[saisons] ${s.code} : terminée, thèmes gardés par les participants.`);
      if (!opts.dryRun) {
        await unlockSeasonThemes(db, s.id, now);
        await db.update(seasons).set({ status: 'ended' }).where(eq(seasons.id, s.id));
      }
      report[s.code] = 'ended';
    }
  }
  return report;
}

/** Thème de la saison gardé pour toujours par ses participants (§26.3 ter). */
export async function unlockSeasonThemes(db: Db, seasonId: number, now: Date): Promise<number> {
  const { rowCount } = await db.execute(sql`
    insert into user_ui_themes (user_id, theme_slug, unlocked_at)
    select us.user_id, t.slug, ${now} from user_seasons us
    join ui_themes t on t.season_id = us.season_id
    where us.season_id = ${seasonId} and us.participant_number is not null
    on conflict do nothing
  `);
  return rowCount ?? 0;
}

/**
 * Récompenses de classement d'une saison, calculées (pas versées) : top 100, rangs en % des
 * participants, rang exact pour les autres. Recalculables tant qu'elles ne sont pas versées.
 */
export async function computeSeasonAwards(
  db: Db,
  settings: Settings,
  code: string,
): Promise<{ finishers: number; participants: number; top: number }> {
  const [season] = await db.select().from(seasons).where(eq(seasons.code, code));
  if (!season) throw new Error(`Saison inconnue : ${code}`);
  const eco = await settings.economy(season.id);
  const { rows } = await db.execute<{
    user_id: number;
    completed_at: Date;
    tier: number;
    created_at: Date;
    verified: boolean;
    sanctioned: boolean;
  }>(sql`
    select us.user_id, us.completed_at, us.tier, u.created_at,
           u.email_verified_at is not null as verified, u.sanctioned_at is not null as sanctioned
    from user_seasons us join users u on u.id = us.user_id
    where us.season_id = ${season.id} and us.completed_at is not null
  `);
  const ranked = rankFinishers(
    rows
      .filter((r) =>
        leaderboardEligible(
          {
            createdAt: new Date(r.created_at),
            emailVerified: r.verified,
            sanctioned: r.sanctioned,
          },
          season.startsAt,
        ),
      )
      .map((r) => ({
        userId: r.user_id,
        completedAt: new Date(r.completed_at),
        passTier: r.tier,
        accountCreatedAt: new Date(r.created_at),
      })),
  );
  const [{ n: participants }] = (
    await db.execute<{ n: number }>(sql`
      select count(*)::int as n from user_seasons
      where season_id = ${season.id} and participant_number is not null
    `)
  ).rows as [{ n: number }];
  await db.transaction(async (tx) => {
    await tx
      .delete(seasonAwards)
      .where(and(eq(seasonAwards.seasonId, season.id), isNull(seasonAwards.grantedAt)));
    for (const f of ranked) {
      const r = rankReward(f.rank, participants, season.code, eco);
      await tx
        .insert(seasonAwards)
        .values({
          userId: f.userId,
          seasonId: season.id,
          rank: f.rank,
          kind: r.kind,
          title: r.title,
          topPercent: r.topPercent,
          holoNumber: r.holoNumber,
          collectionPacks: r.collectionPacks,
          cosmetics: r.cosmetics,
        })
        .onConflictDoNothing();
    }
  });
  return {
    finishers: ranked.length,
    participants,
    top: ranked.filter((f) => f.rank <= 100).length,
  };
}

/** Verse les récompenses calculées (après vérification du top 100 à la main). */
export async function grantSeasonAwards(db: Db, code: string, now: Date): Promise<number> {
  const [season] = await db.select().from(seasons).where(eq(seasons.code, code));
  if (!season) throw new Error(`Saison inconnue : ${code}`);
  const pending = await db
    .select()
    .from(seasonAwards)
    .where(and(eq(seasonAwards.seasonId, season.id), isNull(seasonAwards.grantedAt)));
  for (const a of pending) {
    await db.transaction(async (tx) => {
      const cosmetic = (ref: string, kind: string) =>
        tx.execute(sql`
        insert into user_cosmetics (user_id, cosmetic_ref, kind, season_id, obtained_at)
        values (${a.userId}, ${ref}, ${kind}, ${season.id}, ${now}) on conflict do nothing
      `);
      for (const kind of a.cosmetics) await cosmetic(`${season.code}:rank:${kind}`, kind);
      if (a.title)
        await cosmetic(`${season.code}:title:${seasonTitle(a.title, season.code)}`, 'title');
      if (a.holoNumber)
        await cosmetic(`${season.code}:seasonCardHolo:${a.holoNumber}`, 'seasonCardHolo');
      if (a.collectionPacks) {
        await tx
          .update(userSeasons)
          .set({ collectionPacks: sql`${userSeasons.collectionPacks} + ${a.collectionPacks}` })
          .where(and(eq(userSeasons.userId, a.userId), eq(userSeasons.seasonId, season.id)));
      }
      await tx
        .update(seasonAwards)
        .set({ grantedAt: now })
        .where(and(eq(seasonAwards.userId, a.userId), eq(seasonAwards.seasonId, season.id)));
    });
  }
  return pending.length;
}

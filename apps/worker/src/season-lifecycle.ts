import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  botConfigured,
  createMailer,
  currencyLedger,
  enqueueBotEvent,
  moderationLog,
  notifications,
  users,
  seasonAwards,
  seasons,
  userSeasons,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  EXTENSION_DAYS,
  duelSeasonReward,
  factionStandings,
  NOT_READY_CRITICAL_DAYS,
  addParisDays,
  leaderboardEligible,
  parisDaysBetween,
  parisParts,
  parisWeekKey,
  needsExtension,
  rankFinishers,
  rankReward,
  seasonTitle,
  seasonTokensToShards,
  type SeasonStatus,
} from '@pixpedia/shared';

/**
 * Message aux admins (§26.3 quinquies) : journal du job, salon Discord admin si
 * `DISCORD_ADMIN_WEBHOOK`, et email à chaque admin si SMTP est configuré. Un envoi raté ne
 * bloque jamais la bascule d'une saison.
 */
export type Notify = (text: string) => Promise<void>;

export function adminNotify(db: Db, env: NodeJS.ProcessEnv, log: (m: string) => void): Notify {
  const url = env.DISCORD_ADMIN_WEBHOOK;
  const mailer = createMailer(env, log);
  return async (text) => {
    log(`[saisons] ${text}`);
    if (url) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: text.slice(0, 1900) }),
        });
        if (!res.ok) log(`[saisons] webhook admin : HTTP ${res.status}`);
      } catch (err) {
        log(`[saisons] webhook admin : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!mailer.configured) return;
    const admins = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.role, 'admin'));
    for (const a of admins) {
      try {
        await mailer.send({ to: a.email, subject: `[Pixpedia] ${text.slice(0, 80)}`, text });
      } catch (err) {
        log(`[saisons] email admin : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
}

/** Une alerte du planificateur, une seule fois par saison et par sorte (journal de la modération). */
async function alertOnce(db: Db, code: string, kind: string, text: string, notify: Notify) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from moderation_log
    where action = 'season_alert' and details->>'code' = ${code} and details->>'kind' = ${kind}
  `);
  if (rows[0]!.n) return;
  await db
    .insert(moderationLog)
    .values({ adminId: null, action: 'season_alert', details: { code, kind, text } });
  await notify(text);
}

/**
 * Vie d'une saison (spec §26.3, §26.3 bis, §26.3 ter, §26.3 quinquies), un seul job
 * (`season-lifecycle`) :
 * - programmée → en cours à son début, si la remise à zéro de la bêta est faite quand elle est
 *   demandée (S1) ;
 * - fin des packs de saison → transition : récompenses de classement **calculées** (en attente
 *   de vérification du top 100, `pnpm worker:season awards S0 --grant` pour les verser) ;
 * - fin de la saison : si la suivante n'est pas programmée, **prolongée d'une semaine** (jamais
 *   de trou), sinon terminée et le thème d'interface gardé par les participants ;
 * - alerte à J−3 si la suivante n'est pas programmée ; annonces programmées envoyées.
 * Une saison sans date de fin reste en cours.
 */
export async function runSeasonLifecycle(
  db: Db,
  settings: Settings,
  now: Date,
  opts: { dryRun: boolean; log: (m: string) => void; notify?: Notify },
): Promise<Record<string, unknown>> {
  const notify = opts.notify ?? adminNotify(db, process.env, opts.log);
  const report: Record<string, unknown> = {};
  // Copies de test de la bêta (`beta_of_id`) : hors du calendrier, jamais avancées ni closes.
  const all = await db
    .select()
    .from(seasons)
    .where(isNull(seasons.betaOfId))
    .orderBy(seasons.startsAt);
  const nextOf = (s: (typeof all)[number]) =>
    all.find((o) => o.startsAt > s.startsAt && o.status !== 'ended') ?? null;
  for (const s of all) {
    const betaResetPending = s.requiresBetaReset && !s.betaResetAt;
    if (s.status === 'scheduled' && s.startsAt <= now && (!s.endsAt || s.endsAt > now)) {
      if (betaResetPending) {
        report[s.code] = 'waiting_beta_reset';
      } else {
        opts.log(`[saisons] ${s.code} : en cours.`);
        if (!opts.dryRun) {
          await db.update(seasons).set({ status: 'active' }).where(eq(seasons.id, s.id));
          await notify(`Saison ${s.code} « ${s.name} » lancée.`);
          // Rareté figée par série au début de la S1 (et des suivantes) : la S0 reste un brouillon.
          if (s.number >= 1) {
            const frozen = await freezeCurrentSeries(db, now, s.code);
            if (frozen) await notify(`Série ${frozen} figée : raretés et stats définitives.`);
          }
          await enqueueBotEvent(
            db,
            'season_started',
            { code: s.code, name: s.name, startsAt: s.startsAt, playEndsAt: s.playEndsAt },
            now,
            `season_started:${s.code}`,
          );
        }
        report[s.code] = 'active';
      }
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
    // Fin des packs dans 3 jours : annonce pour le bot (#saison), une fois.
    if (
      !opts.dryRun &&
      s.status === 'active' &&
      s.playEndsAt &&
      s.playEndsAt > now &&
      s.playEndsAt.getTime() - now.getTime() <= 3 * 86_400_000
    ) {
      await enqueueBotEvent(
        db,
        'season_ending',
        { code: s.code, name: s.name, playEndsAt: s.playEndsAt, endsAt: s.endsAt },
        now,
        `season_ending:${s.code}`,
      );
    }
    const next = nextOf(s);
    // J−3 : la saison suivante n'est toujours pas programmée.
    if (
      !opts.dryRun &&
      next &&
      s.endsAt &&
      (s.status === 'active' || s.status === 'transition') &&
      s.endsAt.getTime() - now.getTime() <= NOT_READY_CRITICAL_DAYS * 86_400_000 &&
      (next.status !== 'scheduled' || (next.requiresBetaReset && !next.betaResetAt))
    ) {
      await alertOnce(
        db,
        next.code,
        `j-3:${next.startsAt.toISOString()}`,
        `${next.code} commence dans moins de ${NOT_READY_CRITICAL_DAYS} jours et n'est pas programmée${next.requiresBetaReset && !next.betaResetAt ? ' (remise à zéro de la bêta à faire)' : ''}. Sans ça, ${s.code} sera prolongée d'une semaine.`,
        notify,
      );
    }
    if (s.status !== 'ended' && s.endsAt && s.endsAt <= now) {
      const status = (s.status === 'transition' ? 'transition' : 'active') as
        'active' | 'transition';
      if (
        next &&
        needsExtension(
          { status, endsAt: s.endsAt },
          {
            status: next.status as SeasonStatus,
            startsAt: next.startsAt,
            betaResetPending: next.requiresBetaReset && !next.betaResetAt,
          },
          now,
        )
      ) {
        opts.log(
          `[saisons] ${s.code} : prolongée de ${EXTENSION_DAYS} jours (${next.code} pas programmée).`,
        );
        if (!opts.dryRun) await extendSeason(db, s, next);
        await notify(
          `${s.code} prolongée d'une semaine : ${next.code} n'était pas programmée à J0.`,
        );
        report[s.code] = 'extended';
        continue;
      }
      opts.log(`[saisons] ${s.code} : terminée, thèmes gardés par les participants.`);
      if (!opts.dryRun) {
        await unlockSeasonThemes(db, s.id, now);
        const converted = await convertSeasonTokens(db, settings, s, now);
        if (converted.players)
          await notify(
            `${s.code} : jetons restants convertis, ${converted.shards} éclats versés à ${converted.players} joueurs.`,
          );
        const duelists = await grantDuelSeasonRewards(db, settings, s, now);
        if (duelists)
          await notify(`${s.code} : récompenses de duel versées à ${duelists} joueurs classés.`);
        const winner = await grantFactionWinner(db, settings, s, now);
        if (winner) {
          await notify(
            `${s.code} : le camp ${winner.name} gagne (${winner.members} membres actifs récompensés).`,
          );
        }
        await db.update(seasons).set({ status: 'ended' }).where(eq(seasons.id, s.id));
      }
      report[s.code] = 'ended';
    }
  }
  report.announcements = await sendDueAnnouncements(db, now, opts);
  if (await enqueueSeasonCountdown(db, now, opts.dryRun)) report.countdown = 'queued';
  const warned = await warnBetaReset(db, now, opts.dryRun);
  if (warned) report.betaResetWarned = warned;
  return report;
}

/**
 * Gel de la série en cours (`series.released_at`) : plus aucun recalcul de rareté ni de stats.
 * Idempotent ; renvoie le code de la série figée, `null` si elle l'était déjà.
 */
export async function freezeCurrentSeries(db: Db, now: Date, seasonCode: string) {
  const { rows } = await db.execute<{ code: string }>(sql`
    update series set released_at = ${now.toISOString()}::timestamptz
    where id = (select id from series order by id desc limit 1) and released_at is null
    returning code
  `);
  const code = rows[0]?.code ?? null;
  if (code) {
    await db.insert(moderationLog).values({
      adminId: null,
      action: 'series_frozen',
      targetType: 'series',
      targetId: code,
      details: { season: seasonCode },
    });
  }
  return code;
}

/**
 * Message aux joueurs à J−7 de la saison qui exige la remise à zéro de la bêta (§26.13) :
 * notification à chaque compte non banni et annonce Discord, une seule fois (journal).
 */
export async function warnBetaReset(db: Db, now: Date, dryRun = false): Promise<number> {
  const { rows } = await db.execute<{ id: number; code: string; starts_at: Date }>(sql`
    select id, code, starts_at from seasons
    where requires_beta_reset and beta_reset_at is null
      and starts_at > ${now} and starts_at <= ${addParisDays(now, 7)}
      and not exists (
        select 1 from moderation_log l where l.action = 'beta_reset_warned' and l.target_id = seasons.code
      )
    order by starts_at limit 1
  `);
  const s = rows[0];
  if (!s || dryRun) return 0;
  const date = new Date(s.starts_at).toISOString();
  return db.transaction(async (tx) => {
    const { rowCount } = await tx.execute(sql`
      insert into notifications (user_id, kind, payload, created_at)
      select id, 'beta_reset_soon', ${JSON.stringify({ season: s.code, date })}::jsonb, ${now.toISOString()}::timestamptz
      from users where banned_at is null
    `);
    await enqueueBotEvent(
      tx,
      'announcement',
      {
        title: 'Fin de la bêta dans 7 jours',
        body: `Le ${new Date(date).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}, la progression de tous les comptes est remise à zéro pour le lancement de ${s.code}. Ton compte, tes amis, ton clan et tes récompenses de testeur (carte, titre, thème) restent.`,
        by: 'Pixpedia',
      },
      now,
      `beta_reset_warned:${s.code}`,
    );
    await tx.insert(moderationLog).values({
      adminId: null,
      action: 'beta_reset_warned',
      targetType: 'season',
      targetId: s.code,
      details: { notified: rowCount ?? 0 },
    });
    return rowCount ?? 0;
  });
}

/**
 * Compte à rebours hebdomadaire dans #saison (bot) : le lundi à partir de 10 h, une fois par
 * semaine, sauf la semaine du lancement et les 3 derniers jours (annonces dédiées).
 */
export async function enqueueSeasonCountdown(db: Db, now: Date, dryRun = false) {
  const p = parisParts(now);
  if (p.weekday !== 1 || p.hour < 10) return false;
  const [s] = await db
    .select()
    .from(seasons)
    .where(and(eq(seasons.status, 'active'), isNull(seasons.betaOfId)))
    .orderBy(seasons.startsAt)
    .limit(1);
  if (!s?.playEndsAt || s.playEndsAt <= now) return false;
  const daysLeft = parisDaysBetween(now, s.playEndsAt);
  if (daysLeft <= 3 || parisDaysBetween(s.startsAt, now) < 3) return false;
  if (dryRun) return true;
  await enqueueBotEvent(
    db,
    'season_countdown',
    { code: s.code, name: s.name, playEndsAt: s.playEndsAt, daysLeft },
    now,
    `season_countdown:${s.code}:${parisWeekKey(now)}`,
  );
  return true;
}

/**
 * Prolongation d'une semaine : la saison en cours finit 7 jours plus tard (sa transition dure
 * une semaine de plus) et la suivante, qui reste à programmer, est décalée d'autant : ni trou
 * ni chevauchement.
 */
async function extendSeason(
  db: Db,
  s: typeof seasons.$inferSelect,
  next: typeof seasons.$inferSelect,
): Promise<void> {
  const plus = (d: Date | null) => (d ? addParisDays(d, EXTENSION_DAYS) : null);
  await db.transaction(async (tx) => {
    await tx
      .update(seasons)
      .set({
        endsAt: plus(s.endsAt),
        extendedDays: s.extendedDays + EXTENSION_DAYS,
      })
      .where(eq(seasons.id, s.id));
    await tx
      .update(seasons)
      .set({
        startsAt: plus(next.startsAt)!,
        playEndsAt: plus(next.playEndsAt),
        endsAt: plus(next.endsAt),
      })
      .where(eq(seasons.id, next.id));
    await tx.insert(moderationLog).values({
      adminId: null,
      action: 'season',
      details: { code: s.code, what: 'extended', days: EXTENSION_DAYS, next: next.code },
    });
  });
}

/**
 * Annonces programmées et dues (saison prête ou plus) : envoyées au salon Discord des annonces
 * (`DISCORD_ANNOUNCE_WEBHOOK`). Sans webhook, elles attendent (la connexion Discord vient au
 * lot 5).
 */
export async function sendDueAnnouncements(
  db: Db,
  now: Date,
  opts: { dryRun: boolean; log: (m: string) => void },
): Promise<number> {
  const { rows } = await db.execute<{
    season_id: number;
    kind: string;
    title: string;
    body: string;
    code: string;
  }>(sql`
    select a.season_id, a.kind, a.title, a.body, s.code from season_announcements a
    join seasons s on s.id = a.season_id
    where a.sent_at is null and a.scheduled_at <= ${now} and s.status <> 'draft'
  `);
  const url = process.env.DISCORD_ANNOUNCE_WEBHOOK;
  if (!rows.length) return 0;
  // Bot branché : l'annonce part par lui (#annonces), dans la même transaction que `sent_at`.
  if (botConfigured() && !opts.dryRun) {
    for (const a of rows) {
      await db.transaction(async (tx) => {
        await enqueueBotEvent(
          tx,
          'announcement',
          { title: a.title, body: a.body, by: 'Pixpedia' },
          now,
          `season_announcement:${a.season_id}:${a.kind}`,
        );
        await tx.execute(sql`
          update season_announcements set sent_at = ${now} where season_id = ${a.season_id} and kind = ${a.kind}
        `);
      });
    }
    return rows.length;
  }
  if (!url || opts.dryRun) {
    opts.log(
      `[saisons] ${rows.length} annonce(s) due(s)${url ? '' : ', en attente du webhook Discord'}.`,
    );
    return 0;
  }
  let sent = 0;
  for (const a of rows) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: `**${a.title}**\n${a.body}`.slice(0, 1900) }),
    });
    if (!res.ok) {
      opts.log(`[saisons] annonce ${a.code} ${a.kind} : HTTP ${res.status}`);
      continue;
    }
    await db.execute(sql`
      update season_announcements set sent_at = ${now} where season_id = ${a.season_id} and kind = ${a.kind}
    `);
    sent++;
  }
  return sent;
}

/**
 * Camp vainqueur d'une saison à factions (§26.3 quater) : meilleure moyenne de points par
 * joueur actif. Ses membres actifs (au moins un point) reçoivent le titre et les cosmétiques
 * de `factions.winnerRewards`, une seule fois (références uniques). `null` sans faction.
 */
export async function grantFactionWinner(
  db: Db,
  settings: Settings,
  season: typeof seasons.$inferSelect,
  now: Date,
): Promise<{ slug: string; name: string; members: number } | null> {
  const { rows } = await db.execute<{
    slug: string;
    name: string;
    points: number;
    active: number;
  }>(sql`
    select f.slug, f.name, coalesce(sum(p.points), 0)::int as points,
           count(distinct p.user_id)::int as active
    from season_factions f
    left join faction_points p on p.season_id = f.season_id and p.faction_slug = f.slug
    where f.season_id = ${season.id}
    group by f.slug, f.name
  `);
  const [winner] = factionStandings(
    rows.map((r) => ({ slug: r.slug, points: r.points, activePlayers: r.active })),
  );
  if (!winner || winner.points <= 0) return null;
  const name = rows.find((r) => r.slug === winner.slug)!.name;
  const rewards = (await settings.economy(season.id))['factions.winnerRewards'];
  const title = rewards.title.replaceAll('{name}', season.name).replaceAll('{season}', season.code);
  const members = await db.transaction(async (tx) => {
    const { rows: users } = await tx.execute<{ user_id: number }>(sql`
      select distinct user_id from faction_points
      where season_id = ${season.id} and faction_slug = ${winner.slug}
    `);
    const refs: [string, string][] = [
      [`${season.code}:title:${title}`, 'title'],
      ...rewards.cosmetics.map(
        (kind) => [`${season.code}:faction:${winner.slug}:${kind}`, kind] as [string, string],
      ),
    ];
    for (const u of users) {
      for (const [ref, kind] of refs) {
        await tx.execute(sql`
          insert into user_cosmetics (user_id, cosmetic_ref, kind, season_id, obtained_at)
          values (${u.user_id}, ${ref}, ${kind}, ${season.id}, ${now}) on conflict do nothing
        `);
      }
    }
    await tx.insert(moderationLog).values({
      adminId: null,
      action: 'season',
      details: {
        code: season.code,
        what: 'faction_winner',
        faction: winner.slug,
        members: users.length,
      },
    });
    return users.length;
  });
  return { slug: winner.slug, name, members };
}

/**
 * Fin de saison (décision du 15/12) : les jetons restants deviennent des éclats libres selon
 * `seasonTokens.endConversion` (par défaut 10 jetons = 10 éclats, sans limite), journalisés
 * `season_tokens` et notifiés. Le solde de jetons est remis à 0 dans la même transaction : la
 * fonction peut tourner deux fois sans rien verser en double. Les Pixels ne sont pas convertis :
 * ils restent dans la saison close et ne servent plus (§26.8, perdus).
 */
export async function convertSeasonTokens(
  db: Db,
  settings: Settings,
  season: typeof seasons.$inferSelect,
  now: Date,
): Promise<{ players: number; shards: number }> {
  const rule = (await settings.economy(season.id))['seasonTokens.endConversion'];
  return db.transaction(async (tx) => {
    // Verrou des lignes : un achat ou une fabrication en cours ne peut pas croiser la remise à 0.
    const { rows } = await tx.execute<{ user_id: number; tokens: number }>(sql`
      select user_id, tokens from user_seasons
      where season_id = ${season.id} and tokens > 0
      order by user_id
      for update
    `);
    let players = 0;
    let total = 0;
    for (const r of rows) {
      const shards = seasonTokensToShards(r.tokens, rule);
      await tx.execute(sql`
        update user_seasons set tokens = 0
        where user_id = ${r.user_id} and season_id = ${season.id}
      `);
      if (!shards) continue;
      await tx
        .update(users)
        .set({ shards: sql`${users.shards} + ${shards}` })
        .where(eq(users.id, r.user_id));
      await tx.insert(currencyLedger).values({
        userId: r.user_id,
        currency: 'shards',
        delta: shards,
        reason: 'season_tokens',
        refId: season.id,
      });
      await tx.insert(notifications).values({
        userId: r.user_id,
        kind: 'season_tokens',
        payload: { shards, tokens: r.tokens, code: season.code },
        createdAt: now,
      });
      players++;
      total += shards;
    }
    await tx.insert(moderationLog).values({
      adminId: null,
      action: 'season',
      details: { code: season.code, what: 'tokens_converted', players, shards: total, rule },
    });
    return { players, shards: total };
  });
}

/**
 * Fin d'une saison de combat (alignée sur la saison du jeu, décision du 16/10) : chaque joueur
 * classé (placement fini) reçoit les cosmétiques de son meilleur rang atteint
 * (`duel.ranking.seasonRewards`), une seule fois. Renvoie le nombre de joueurs récompensés.
 */
export async function grantDuelSeasonRewards(
  db: Db,
  settings: Settings,
  season: typeof seasons.$inferSelect,
  now: Date,
): Promise<number> {
  const ranking = (await settings.economy(season.id))['duel.ranking'];
  const { rows } = await db.execute<{ user_id: number; peak: number }>(sql`
    select user_id, peak from duel_ratings
    where season_key = ${season.id} and games >= ${ranking.placementBotGames}
  `);
  let rewarded = 0;
  await db.transaction(async (tx) => {
    for (const r of rows) {
      const reward = duelSeasonReward(r.peak, ranking.ranks, ranking.seasonRewards);
      if (!reward) continue;
      const refs: [string, string][] = [
        ...reward.cosmetics.map(
          (kind) => [`${season.code}:duel:${reward.rank}:${kind}`, kind] as [string, string],
        ),
        ...(reward.title
          ? [
              [
                `${season.code}:title:${reward.title.replaceAll('{season}', season.code)}`,
                'title',
              ] as [string, string],
            ]
          : []),
      ];
      for (const [ref, kind] of refs) {
        await tx.execute(sql`
          insert into user_cosmetics (user_id, cosmetic_ref, kind, season_id, obtained_at)
          values (${r.user_id}, ${ref}, ${kind}, ${season.id}, ${now}) on conflict do nothing
        `);
      }
      rewarded++;
    }
  });
  return rewarded;
}

/** Thème de la saison gardé pour toujours par ses participants (§26.3 ter). */
export async function unlockSeasonThemes(db: Db, seasonId: number, now: Date): Promise<number> {
  const { rowCount } = await db.execute(sql`
    insert into user_ui_themes (user_id, theme_slug, unlocked_at)
    select us.user_id, t.slug, ${now} from user_seasons us
    join seasons s on s.id = us.season_id
    join ui_themes t on t.slug = s.theme_slug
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
           u.email_verified_at is not null as verified, -- Retirés du classement : sanctionnés, bannis, et comptes liés autres que le principal (§25.3.1).
           (u.sanctioned_at is not null or u.banned_at is not null
            or exists (select 1 from discord_links l where l.user_id = u.id and not l.is_primary)) as sanctioned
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
          eco['season.leaderboard'],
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

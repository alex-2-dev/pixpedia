import { and, count, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { cardReviews, cards, games, reports, type Db } from '@pixpedia/db';
import {
  REPORT_QUARANTINE_THRESHOLD,
  cardReviewSchema,
  igdbCoverUrl,
  moderationDecisionSchema,
  reportSchema,
} from '@pixpedia/shared';
import { requireAdmin, requireUser } from '../auth/plugin';
import { loadCardViews } from '../cards';
import { ApiError, sendInvalid } from '../errors';
import { applyDecision } from '../services/moderation';

const idParams = z.object({ id: z.coerce.number().int().positive() });
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  pending: z.enum(['1', '0']).optional(),
  /** Quarantaine : les plus connus d'abord (défaut), nom, année de sortie ou raison. */
  sort: z.enum(['votes', 'name', 'year', 'reason']).default('votes'),
  dir: z.enum(['asc', 'desc']).optional(),
});
const CURRENT_SERIES = sql`(select id from series order by id desc limit 1)`;

/**
 * Modération (spec §4.4, phase 6) : signalement par les joueurs, et back-office des admins
 * (signalements, quarantaine, revue des cartes Boss et plus, journal).
 */
export const moderationRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const fail = (err: unknown, reply: Parameters<typeof sendInvalid>[0]) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
    throw err;
  };

  /** Signaler un jeu : un signalement ouvert par joueur et par jeu ; quarantaine au 3e. */
  app.post(
    '/games/:id/report',
    { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const params = idParams.safeParse(req.params);
      const body = reportSchema.safeParse(req.body);
      if (!params.success) return sendInvalid(reply, params.error);
      if (!body.success) return sendInvalid(reply, body.error);
      const gameId = params.data.id;
      const [game] = await db.select({ id: games.id }).from(games).where(eq(games.id, gameId));
      if (!game) return reply.code(404).send({ error: 'game_not_found' });
      const inserted = await db
        .insert(reports)
        .values({
          userId: req.user!.id,
          gameId,
          reason: body.data.reason,
          comment: body.data.comment || null,
        })
        .onConflictDoNothing()
        .returning({ id: reports.id });
      if (!inserted.length) return reply.code(409).send({ error: 'already_reported' });

      const [open] = await db
        .select({ n: count() })
        .from(reports)
        .where(and(eq(reports.gameId, gameId), eq(reports.status, 'open')));
      let quarantined = false;
      if (open!.n >= REPORT_QUARANTINE_THRESHOLD) {
        const [g] = await db
          .select({ status: games.status })
          .from(games)
          .where(eq(games.id, gameId));
        if (g?.status === 'eligible') {
          // Décision automatique, gardée aux réimports ; les signalements restent ouverts
          // pour qu'un modérateur tranche ensuite.
          await applyDecision(db, null, gameId, 'quarantine', 'signalements', {
            keepReports: true,
          });
          quarantined = true;
        }
      }
      return reply.code(201).send({ reported: true, quarantined });
    },
  );

  /** Compteurs du back-office. */
  app.get('/admin/summary', { preHandler: requireAdmin }, async () => {
    const { rows } = await db.execute<{
      reports: number;
      quarantine: number;
      review_total: number;
      review_done: number;
      avatars: number;
    }>(sql`
      select
        (select count(distinct game_id) from reports where status = 'open')::int as reports,
        (select count(*) from games where status = 'quarantine')::int as quarantine,
        (select count(*) from cards c join games g on g.id = c.game_id
          where c.series_id = ${CURRENT_SERIES} and g.status = 'eligible'
            and c.rarity in ('boss', 'final', 'hof'))::int as review_total,
        (select count(*) from card_reviews r join cards c on c.id = r.card_id
          join games g on g.id = c.game_id
          where c.series_id = ${CURRENT_SERIES} and g.status = 'eligible'
            and c.rarity in ('boss', 'final', 'hof'))::int as review_done,
        (select count(*) from avatar_uploads where status = 'pending')::int as avatars
    `);
    const r = rows[0]!;
    return {
      openReports: r.reports,
      quarantine: r.quarantine,
      review: { total: r.review_total, done: r.review_done },
      pendingAvatars: r.avatars,
    };
  });

  /** Jeux signalés (signalements ouverts), les plus signalés d'abord. */
  app.get('/admin/reports', { preHandler: requireAdmin }, async () => {
    const { rows } = await db.execute<{
      game_id: number;
      name: string;
      status: string;
      cover_image_id: string | null;
      cover_hidden: boolean | null;
      n: number;
      items: { reason: string; comment: string | null; username: string; createdAt: string }[];
    }>(sql`
      select g.id as game_id, g.name, g.status, g.cover_image_id, gm.cover_hidden,
             count(*)::int as n,
             jsonb_agg(jsonb_build_object('reason', r.reason, 'comment', r.comment,
               'username', u.username, 'createdAt', r.created_at) order by r.created_at) as items
      from reports r
      join games g on g.id = r.game_id
      join users u on u.id = r.user_id
      left join game_moderation gm on gm.game_id = g.id
      where r.status = 'open'
      group by g.id, gm.cover_hidden
      order by count(*) desc, min(r.created_at)
      limit 200
    `);
    return {
      games: rows.map((r) => ({
        gameId: r.game_id,
        name: r.name,
        status: r.status,
        coverUrl: r.cover_image_id ? igdbCoverUrl(r.cover_image_id) : null,
        coverHidden: r.cover_hidden ?? false,
        count: r.n,
        reports: r.items,
      })),
    };
  });

  /** Jeux en quarantaine, à valider ou exclure. */
  app.get('/admin/quarantine', { preHandler: requireAdmin }, async (req, reply) => {
    const q = pageQuery.safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { page, pageSize, sort } = q.data;
    // Sens naturel : plus de votes, A → Z, plus récents, raisons A → Z ; `dir` l'inverse.
    const natural = { votes: 'desc', name: 'asc', year: 'desc', reason: 'asc' } as const;
    const d = (q.data.dir ?? natural[sort]) === 'asc' ? sql`asc` : sql`desc`;
    const order = {
      votes: sql`total_rating_count ${d} nulls last, id`,
      name: sql`lower(name) ${d}, id`,
      year: sql`first_release_date ${d} nulls last, lower(name)`,
      reason: sql`status_reason ${d}, total_rating_count desc nulls last, id`,
    }[sort];
    const { rows } = await db.execute<{
      id: number;
      name: string;
      reason: string | null;
      cover_image_id: string | null;
      year: string | null;
      votes: number;
      total: number;
    }>(sql`
      select id, name, status_reason as reason, cover_image_id,
             extract(year from first_release_date)::text as year,
             total_rating_count as votes, count(*) over ()::int as total
      from games where status = 'quarantine'
      order by ${order}
      limit ${pageSize} offset ${(page - 1) * pageSize}
    `);
    return {
      page,
      total: rows[0]?.total ?? 0,
      games: rows.map((r) => ({
        gameId: r.id,
        name: r.name,
        reason: r.reason,
        year: r.year ? Number(r.year) : null,
        votes: r.votes,
        coverUrl: r.cover_image_id ? igdbCoverUrl(r.cover_image_id) : null,
      })),
    };
  });

  /** Décision sur un jeu : valider, quarantaine, exclure, masquer la jaquette, rejeter. */
  app.post('/admin/games/:id/decision', { preHandler: requireAdmin }, async (req, reply) => {
    const params = idParams.safeParse(req.params);
    const body = moderationDecisionSchema.safeParse(req.body);
    if (!params.success) return sendInvalid(reply, params.error);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      return await applyDecision(
        db,
        req.user!.id,
        params.data.id,
        body.data.action,
        body.data.reason,
      );
    } catch (err) {
      return fail(err, reply);
    }
  });

  /** Liste noire (`blocked_games`) et jaquettes neutres (`cover_hidden`). */
  app.get('/admin/moderation/blocklist', { preHandler: requireAdmin }, async () => {
    const { rows: blocked } = await db.execute<Record<string, unknown>>(sql`
      select b.game_id, g.name, b.reason, b.created_at, u.username as created_by
      from blocked_games b join games g on g.id = b.game_id left join users u on u.id = b.created_by
      order by b.created_at desc limit 1000
    `);
    const { rows: covers } = await db.execute<Record<string, unknown>>(sql`
      select m.game_id, g.name, m.reason, m.decided_at, u.username as decided_by
      from game_moderation m join games g on g.id = m.game_id left join users u on u.id = m.decided_by
      where m.cover_hidden order by m.decided_at desc limit 1000
    `);
    return { blocked, covers };
  });

  /** Revue initiale : cartes Boss et plus de la série en cours, non revues d'abord. */
  app.get('/admin/review', { preHandler: requireAdmin }, async (req, reply) => {
    const q = pageQuery.safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { page, pageSize, pending } = q.data;
    const { rows } = await db.execute<{
      card_id: number;
      verdict: string | null;
      total: number;
    }>(sql`
      select c.id as card_id, r.verdict, count(*) over ()::int as total
      from cards c
      join games g on g.id = c.game_id
      left join card_reviews r on r.card_id = c.id
      where c.series_id = ${CURRENT_SERIES} and g.status = 'eligible'
        and c.rarity in ('boss', 'final', 'hof')
        ${pending === '0' ? sql`` : sql`and r.card_id is null`}
      order by array_position(array['hof','final','boss'], c.rarity), g.total_rating_count desc nulls last, c.id
      limit ${pageSize} offset ${(page - 1) * pageSize}
    `);
    const views = await loadCardViews(
      db,
      rows.map((r) => r.card_id),
    );
    return {
      page,
      total: rows[0]?.total ?? 0,
      cards: rows.map((r) => ({ ...views.get(r.card_id)!, verdict: r.verdict, discovered: true })),
    };
  });

  /** Verdict de revue : « OK », ou « Problème » (le jeu passe en quarantaine). */
  app.post('/admin/review', { preHandler: requireAdmin }, async (req, reply) => {
    const body = cardReviewSchema.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const [card] = await db
      .select({ gameId: cards.gameId })
      .from(cards)
      .where(eq(cards.id, body.data.cardId));
    if (!card) return reply.code(404).send({ error: 'card_not_found' });
    await db
      .insert(cardReviews)
      .values({ cardId: body.data.cardId, verdict: body.data.verdict, reviewedBy: req.user!.id })
      .onConflictDoUpdate({
        target: cardReviews.cardId,
        set: { verdict: body.data.verdict, reviewedBy: req.user!.id, reviewedAt: sql`now()` },
      });
    if (body.data.verdict === 'problem') {
      await applyDecision(
        db,
        req.user!.id,
        card.gameId,
        'quarantine',
        body.data.reason ?? 'revue initiale',
      );
    }
    return { cardId: body.data.cardId, verdict: body.data.verdict };
  });

  /** Journal des actions de modération, les plus récentes d'abord. */
  app.get('/admin/log', { preHandler: requireAdmin }, async () => {
    const { rows } = await db.execute<{
      id: number;
      action: string;
      game_id: number | null;
      game: string | null;
      admin: string | null;
      details: unknown;
      created_at: string;
    }>(sql`
      select l.id, l.action, l.game_id, g.name as game, u.username as admin, l.details, l.created_at
      from moderation_log l
      left join games g on g.id = l.game_id
      left join users u on u.id = l.admin_id
      -- Actions métier ; le journal complet (requêtes, connexions) est sur /admin/journal.
      where l.action <> 'admin_request' and l.action not like 'admin\_%'
      order by l.created_at desc, l.id desc
      limit 200
    `);
    return {
      entries: rows.map((r) => ({
        id: r.id,
        action: r.action,
        gameId: r.game_id,
        game: r.game,
        admin: r.admin ?? 'automatique',
        details: r.details,
        createdAt: r.created_at,
      })),
    };
  });
};

import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { summaryHash, type Db } from '@pixpedia/db';
import { requireAdmin } from '../auth/plugin';
import { nameMatches } from '../games';
import { listJobRequests } from './admin-catalogue';
import { sendInvalid } from '../errors';

/**
 * Traductions (lot 9, §24.4) : recherche d'un jeu, anglais et français côte à côte, correction
 * manuelle (jamais écrasée ensuite), liste des corrections « à revoir » (anglais changé).
 */
export const translationRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const translateRuns = async () =>
    (await listJobRequests(db, ['job'], 50))
      .filter((r) => r.params.name === 'translate')
      .slice(0, 10);

  /** Relancer les traductions tout de suite (job `translate` du worker, comme la nuit). */
  app.post('/admin/translations/run', { preHandler: requireAdmin }, async (req, reply) => {
    const adminId = (req.staff ?? req.user)!.id;
    // Vérification et insertion sous un même verrou : deux clics simultanés = une seule demande.
    const id = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admin_job:translate'))`);
      const { rows } = await tx.execute<{ id: number }>(sql`
        insert into admin_job_requests (kind, params, requested_by, requested_at)
        select 'job', '{"name":"translate"}'::jsonb, ${adminId}, now()
        where not exists (
          select 1 from admin_job_requests
          where kind = 'job' and params->>'name' = 'translate' and status in ('pending', 'running')
        )
        returning id
      `);
      return rows[0]?.id ?? null;
    });
    if (id === null) return reply.code(409).send({ error: 'translation_running' });
    return { id: Number(id) };
  });

  app.get('/admin/translations/runs', { preHandler: requireAdmin }, async () => ({
    requests: await translateRuns(),
  }));

  app.get('/admin/translations', { preHandler: requireAdmin }, async (req, reply) => {
    const q = z
      .object({ q: z.string().max(80).default(''), review: z.coerce.boolean().default(false) })
      .safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const filter = q.data.review
      ? sql`t.needs_review`
      : q.data.q.trim().length >= 2
        ? nameMatches(sql.raw('g.name'), q.data.q)
        : sql`t.source = 'manual'`;
    const { rows } = await db.execute<{
      game_id: number;
      name: string;
      summary: string | null;
      fr: string | null;
      source: string | null;
      needs_review: boolean | null;
    }>(sql`
      select g.id as game_id, g.name, g.summary, t.summary as fr, t.source, t.needs_review
      from games g left join game_translations t on t.game_id = g.id and t.lang = 'fr'
      where g.summary is not null and ${filter}
      order by g.prestige_score desc nulls last limit 30
    `);
    const { rows: stats } = await db.execute<{ done: number; manual: number; review: number }>(sql`
      select count(*)::int as done, count(*) filter (where source = 'manual')::int as manual,
             count(*) filter (where needs_review)::int as review
      from game_translations where lang = 'fr'
    `);
    return {
      stats: stats[0],
      games: rows.map((r) => ({
        gameId: r.game_id,
        name: r.name,
        en: r.summary,
        fr: r.fr,
        source: r.source,
        needsReview: !!r.needs_review,
      })),
    };
  });

  /**
   * Avancement (barres du back-office) : cartes que les joueurs tirent (jeux connus) et le reste
   * du catalogue, traduites / total, vitesse sur les 10 dernières minutes, fin estimée.
   */
  app.get('/admin/translations/progress', { preHandler: requireAdmin }, async () => {
    const { rows } = await db.execute<{
      known_total: number;
      known_done: number;
      all_total: number;
      all_done: number;
      recent: number;
      last_at: Date | null;
    }>(sql`
      select
        count(*) filter (where g.is_known)::int as known_total,
        count(t.game_id) filter (where g.is_known)::int as known_done,
        count(*) filter (where not g.is_known)::int as all_total,
        count(t.game_id) filter (where not g.is_known)::int as all_done,
        (select count(*)::int from game_translations where lang = 'fr'
           and translated_at > now() - interval '10 minutes') as recent,
        (select max(translated_at) from game_translations where lang = 'fr') as last_at
      from games g left join game_translations t on t.game_id = g.id and t.lang = 'fr'
      where g.status = 'eligible' and g.summary is not null and length(g.summary) > 0
    `);
    const r = rows[0]!;
    const perMinute = r.recent / 10;
    const eta = (left: number) =>
      perMinute > 0 && left > 0 ? new Date(Date.now() + (left / perMinute) * 60_000) : null;
    return {
      perMinute,
      running: !!r.last_at && Date.now() - new Date(r.last_at).getTime() < 120_000,
      lastAt: r.last_at,
      known: { done: r.known_done, total: r.known_total, eta: eta(r.known_total - r.known_done) },
      all: { done: r.all_done, total: r.all_total, eta: eta(r.all_total - r.all_done) },
    };
  });

  app.put('/admin/translations/:gameId', { preHandler: requireAdmin }, async (req, reply) => {
    const p = z.object({ gameId: z.coerce.number().int().positive() }).safeParse(req.params);
    const body = z
      .object({ summary: z.string().trim().min(1).max(5000) })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    const { rows } = await db.execute<{ summary: string | null }>(
      sql`select summary from games where id = ${p.data.gameId}`,
    );
    if (!rows[0]?.summary) return reply.code(404).send({ error: 'game_not_found' });
    await db.execute(sql`
      insert into game_translations (game_id, lang, summary, source, source_hash, needs_review, translated_at)
      values (${p.data.gameId}, 'fr', ${body.data.summary}, 'manual', ${summaryHash(rows[0].summary)}, false, now())
      on conflict (game_id, lang) do update set summary = excluded.summary, source = 'manual',
        source_hash = excluded.source_hash, needs_review = false, translated_at = now()
    `);
    await db.execute(sql`
      insert into moderation_log (admin_id, action, details)
      values (${req.user!.id}, 'translation', ${JSON.stringify({ gameId: p.data.gameId })}::jsonb)
    `);
    return { ok: true };
  });
};

import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';
import { invalidateHelp } from '../services/help';

const list = z.array(z.string().trim().min(1).max(200)).max(20);
const articleBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    questions: list,
    keywords: list,
    pages: z
      .array(
        z
          .string()
          .regex(/^\/[\w/-]*$/)
          .max(120),
      )
      .max(20),
    body: z.string().trim().min(1).max(4000),
    active: z.boolean(),
  })
  .strict();

/**
 * Dashboard → Aide (« Demande à Pix », 25/10) : fiches éditables, questions fréquentes, taux
 * de 👍 par fiche ; page Bêta → questions sans réponse. Section `help` (droits Bêta).
 */
export const adminHelpRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const guard = { preHandler: requireAdmin };

  app.get('/admin/help', guard, async () => {
    const { rows: articles } = await db.execute(sql`
      select a.slug, a.title, a.questions, a.keywords, a.pages, a.body, a.active, a.updated_at,
        (select count(*)::int from help_queries q where q.article_slug = a.slug) as asked,
        (select count(*)::int from help_queries q where q.article_slug = a.slug and q.helpful) as up,
        (select count(*)::int from help_queries q where q.article_slug = a.slug and not q.helpful) as down
      from help_articles a order by a.title
    `);
    const { rows: top } = await db.execute(sql`
      select lower(query) as query, count(*)::int as n, max(article_slug) as slug
      from help_queries group by lower(query) order by n desc, query limit 20
    `);
    const { rows: totals } = await db.execute(sql`
      select count(*)::int as asked, count(*) filter (where article_slug is null)::int as unanswered,
        count(*) filter (where helpful)::int as up, count(*) filter (where helpful = false)::int as down
      from help_queries
    `);
    return { articles, top, totals: totals[0] };
  });

  app.put('/admin/help/:slug', guard, async (req, reply) => {
    const p = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,40}$/) }).safeParse(req.params);
    const b = articleBody.safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const a = b.data;
    await db.execute(sql`
      insert into help_articles (slug, title, questions, keywords, pages, body, active, updated_at, updated_by)
      values (${p.data.slug}, ${a.title}, ${sql.param(a.questions)}::text[], ${sql.param(a.keywords)}::text[], ${sql.param(a.pages)}::text[], ${a.body}, ${a.active}, now(), ${req.user!.id})
      on conflict (slug) do update set title = excluded.title, questions = excluded.questions,
        keywords = excluded.keywords, pages = excluded.pages, body = excluded.body,
        active = excluded.active, updated_at = now(), updated_by = excluded.updated_by
    `);
    invalidateHelp();
    return { ok: true };
  });

  /** Questions sans réponse (30 derniers jours), regroupées, pour compléter les fiches. */
  app.get('/admin/beta/help-unanswered', guard, async () => {
    const { rows } = await db.execute(sql`
      select lower(query) as query, count(*)::int as n, max(created_at) as last,
        array_agg(distinct page) filter (where page is not null) as pages
      from help_queries where article_slug is null
      group by lower(query) order by n desc, last desc limit 100
    `);
    return { questions: rows };
  });
};

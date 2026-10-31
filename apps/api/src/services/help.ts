import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import {
  contextQuestions,
  indexArticles,
  parseHelpMarkdown,
  searchHelp,
  type HelpArticle,
} from '@pixpedia/shared';
import { ApiError } from '../errors';

/**
 * « Demande à Pix » (décision du 25/10), version 1 sans IA : fiches en base (amorcées depuis
 * `docs/aide`), recherche pure (`searchHelp`), chaque question notée (statistiques, questions
 * sans réponse). Version 2 prévue derrière `PIX_AI_ENABLED` (coupé : aucun appel).
 */

/**
 * Ajoute les fiches de `docs/aide` absentes de la base, et met à jour celles qu'aucun admin n'a
 * retouchées (`updated_by` nul) ; une fiche modifiée dans le dashboard n'est jamais écrasée.
 */
export async function seedHelpArticles(db: Db, dir: string): Promise<number> {
  if (!existsSync(dir)) return 0;
  let added = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const a = parseHelpMarkdown(f.replace(/\.md$/, ''), readFileSync(`${dir}/${f}`, 'utf8'));
    const { rows } = await db.execute(sql`
      insert into help_articles (slug, title, questions, keywords, pages, body)
      values (${a.slug}, ${a.title}, ${sql.param(a.questions)}::text[], ${sql.param(a.keywords)}::text[], ${sql.param(a.pages)}::text[], ${a.body})
      on conflict (slug) do update set
        title = excluded.title, questions = excluded.questions, keywords = excluded.keywords,
        pages = excluded.pages, body = excluded.body, updated_at = now()
      where help_articles.updated_by is null
        and (help_articles.body, help_articles.title, help_articles.questions,
             help_articles.keywords, help_articles.pages)
          is distinct from (excluded.body, excluded.title, excluded.questions,
             excluded.keywords, excluded.pages)
      returning slug
    `);
    added += rows.length;
  }
  cache = null;
  return added;
}

let cache: { at: number; list: HelpArticle[]; index: ReturnType<typeof indexArticles> } | null =
  null;

/** Fiches actives, gardées 60 s (vidé à chaque modification dans le dashboard). */
export async function helpArticles(db: Pick<Db, 'execute'>) {
  if (cache && Date.now() - cache.at < 60_000) return cache;
  const { rows } = await db.execute<{
    slug: string;
    title: string;
    questions: string[];
    keywords: string[];
    pages: string[];
    body: string;
  }>(sql`select slug, title, questions, keywords, pages, body from help_articles where active`);
  cache = { at: Date.now(), list: rows, index: indexArticles(rows) };
  return cache;
}
export const invalidateHelp = () => {
  cache = null;
};

export async function searchHelpLogged(
  db: Db,
  q: string,
  page: string | null,
  userId: number | null,
) {
  const { index } = await helpArticles(db);
  const hits = searchHelp(index, q, page ?? undefined);
  const { rows } = await db.execute<{ id: string }>(sql`
    insert into help_queries (query, page, article_slug, user_id)
    values (${q.slice(0, 200)}, ${page?.slice(0, 120) ?? null}, ${hits[0]?.slug ?? null}, ${userId})
    returning id
  `);
  return { queryId: Number(rows[0]!.id), hits };
}

export async function helpContext(db: Db, page: string) {
  const { list } = await helpArticles(db);
  return { questions: contextQuestions(list, page) };
}

/** 👍 / 👎 sur une réponse : seulement sa propre question (ou une question anonyme récente). */
export async function helpFeedback(
  db: Db,
  queryId: number,
  helpful: boolean,
  userId: number | null,
) {
  const { rows } = await db.execute(sql`
    update help_queries set helpful = ${helpful}
    where id = ${queryId} and article_slug is not null
      and (user_id = ${userId} or (user_id is null and ${userId}::int is null))
      and created_at > now() - interval '1 day'
    returning id
  `);
  if (!rows.length) throw new ApiError(404, 'help_query_not_found');
}

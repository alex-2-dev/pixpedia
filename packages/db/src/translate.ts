import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from './client';

/**
 * Traduction des descriptions (lot 9, §24) par LibreTranslate (serveur maison, gratuit). Le nom
 * du jeu n'est jamais traduit : il est remplacé par un jeton avant l'envoi, puis remis. Une
 * traduction manuelle n'est jamais écrasée ; si l'anglais change, elle est marquée « à revoir ».
 */
export const summaryHash = (text: string) => createHash('md5').update(text).digest('hex');

const TOKEN = (i: number) => `ZQX${i}Q`;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Remplace les noms à protéger par des jetons (les plus longs d'abord). */
export function protectNames(text: string, names: readonly string[]) {
  let out = text;
  const used: string[] = [];
  for (const name of [...new Set(names)]
    .filter((n) => n.length >= 3)
    .sort((a, b) => b.length - a.length)) {
    const re = new RegExp(escapeRe(name), 'g');
    if (!re.test(out)) continue;
    out = out.replace(re, TOKEN(used.length));
    used.push(name);
  }
  return {
    text: out,
    restore: (t: string) => used.reduce((acc, n, i) => acc.replaceAll(TOKEN(i), n), t),
  };
}

export async function libreTranslate(
  url: string,
  text: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetcher(`${url.replace(/\/$/, '')}/translate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: text, source: 'en', target: 'fr', format: 'text' }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { translatedText } = (await res.json()) as { translatedText?: string };
      if (!translatedText) throw new Error('réponse vide');
      return translatedText;
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw last;
}

export interface TranslateOptions {
  url: string | undefined;
  /** `tradable` : cartes de la série en cours (Hall of Fame d'abord) ; `all` : tout le catalogue. */
  scope: 'tradable' | 'all';
  limit: number;
  dryRun?: boolean;
  concurrency?: number;
  gameIds?: number[];
  log?: (m: string) => void;
  fetch?: typeof fetch;
}

/** Jeux à traduire : sans traduction, ou dont l'anglais a changé (sauf traduction manuelle). */
async function candidates(db: Db, o: TranslateOptions) {
  const scope = o.gameIds?.length
    ? sql`g.id = any(${sql.param(o.gameIds)}::int[])`
    : o.scope === 'tradable'
      ? sql`exists (select 1 from cards c where c.game_id = g.id and c.series_id = (select max(id) from series))`
      : sql`g.status = 'eligible'`;
  const { rows } = await db.execute<{
    id: number;
    name: string;
    summary: string;
    manual: boolean;
    rank: number;
  }>(sql`
    select g.id, g.name, g.summary, coalesce(t.source = 'manual', false) as manual,
      coalesce((select max(array_position(array['starter','bonus','combo','boss','final','hof'], c.rarity))
                from cards c where c.game_id = g.id), 0) as rank
    from games g left join game_translations t on t.game_id = g.id and t.lang = 'fr'
    where g.summary is not null and length(g.summary) > 0 and ${scope}
      and (t.game_id is null or t.source_hash <> md5(g.summary))
    order by rank desc, g.prestige_score desc nulls last, g.id
    limit ${o.limit}
  `);
  return rows;
}

/**
 * Traduit un lot de jeux (worker `translate`, job de nuit, traduction à la demande). Renvoie le
 * nombre de caractères, de traductions faites, de manuelles à revoir et d'échecs.
 */
export async function translateGames(db: Db, o: TranslateOptions) {
  const log = o.log ?? (() => {});
  const list = await candidates(db, o);
  const chars = list.reduce((a, g) => a + g.summary.length, 0);
  const report = { games: list.length, chars, translated: 0, review: 0, failed: 0 };
  if (o.dryRun || !list.length) return report;
  if (!o.url) {
    log('[traduction] LIBRETRANSLATE_URL absent : rien à faire.');
    return report;
  }
  const work = [...list];
  const one = async () => {
    for (let g = work.shift(); g; g = work.shift()) {
      const hash = summaryHash(g.summary);
      if (g.manual) {
        await db.execute(sql`
          update game_translations set needs_review = true where game_id = ${g.id} and lang = 'fr'
        `);
        report.review++;
        continue;
      }
      try {
        const p = protectNames(g.summary, [g.name]);
        const fr = p.restore(await libreTranslate(o.url!, p.text, o.fetch));
        await db.execute(sql`
          insert into game_translations (game_id, lang, summary, source, source_hash, translated_at)
          values (${g.id}, 'fr', ${fr}, 'libretranslate', ${hash}, now())
          on conflict (game_id, lang) do update set summary = excluded.summary, source = excluded.source,
            source_hash = excluded.source_hash, needs_review = false, translated_at = now()
          where game_translations.source <> 'manual'
        `);
        report.translated++;
        if (report.translated % 200 === 0) log(`[traduction] ${report.translated}/${list.length}`);
      } catch (err) {
        report.failed++;
        log(`[traduction] échec ${g.id} (${g.name}) : ${(err as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, o.concurrency ?? 3) }, one));
  return report;
}

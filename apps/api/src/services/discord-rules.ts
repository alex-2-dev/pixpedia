import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';

/** Règles de départ : `apps/discord-bot/server-layout.json` (clé `rules`). */
function fileRules(): { fr: string[]; en: string[] } {
  const layout = JSON.parse(
    readFileSync(new URL('../../../discord-bot/server-layout.json', import.meta.url), 'utf8'),
  ) as { rules: { fr: string[]; en: string[] } };
  return { fr: layout.rules.fr, en: layout.rules.en };
}

/** Règles en vigueur : dernière version du dashboard, sinon celles du fichier (version 0). */
export async function currentRules(db: Pick<Db, 'execute'>) {
  const { rows } = await db.execute<{ id: number; fr: string[]; en: string[] }>(
    sql`select id, fr, en from discord_rules order by id desc limit 1`,
  );
  const r = rows[0];
  return r ? { version: Number(r.id), fr: r.fr, en: r.en } : { version: 0, ...fileRules() };
}

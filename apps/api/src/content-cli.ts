import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { createDb, createSettings, enqueueBotEvent } from '@pixpedia/db';
import { announcementHash, announcementSchema, eventExportSchema } from '@pixpedia/shared';
import { importEvent } from './services/event-planner';
import { setSeasonEconomy } from './services/season-planner';

/**
 * Contenu préparé dans le dépôt, importé comme depuis le dashboard (même code, même journal),
 * sans toucher la base à la main :
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> event events/BETA-CHASSE.json …
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> season-quests S2 seasons/S2-console-wars.json
 * Un événement importé est toujours un brouillon (liste de contrôle et 2 validations ensuite).
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { admin: { type: 'string' }, 'dry-run': { type: 'boolean' } },
});
const read = (file: string) =>
  JSON.parse(readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), 'utf8')) as unknown;

const { db, pool } = createDb();
try {
  if (!values.admin) throw new Error('--admin <pseudo> obligatoire (compte admin)');
  const { rows } = await db.execute<{ id: number }>(
    sql`select id from users where lower(username) = lower(${values.admin}) and role = 'admin'`,
  );
  const adminId = rows[0]?.id;
  if (!adminId) throw new Error(`${values.admin} n'est pas un compte admin`);
  const [action, ...rest] = positionals;
  if (action === 'event') {
    for (const file of rest) {
      const data = eventExportSchema.parse(read(file));
      if (values['dry-run']) console.log(`[essai] ${data.code} · ${data.name}`);
      else {
        const r = await importEvent(db, adminId, data, {}, new Date());
        console.log(`Événement ${r.code} importé (brouillon).`);
      }
    }
  } else if (action === 'season-quests') {
    const [code, file] = rest;
    if (!code || !file) throw new Error('season-quests <code> <fichier.json>');
    const data = read(file) as { economy?: Record<string, unknown> } | unknown[];
    const quests = Array.isArray(data) ? data : data.economy?.['quests.season'];
    if (!Array.isArray(quests)) throw new Error('pas de quests.season dans le fichier');
    if (values['dry-run']) console.log(`[essai] ${code} : ${quests.length} quêtes`);
    else {
      await setSeasonEconomy(db, createSettings(db, 0), code, 'quests.season', quests, adminId);
      console.log(`Saison ${code} : ${quests.length} quêtes enregistrées.`);
    }
  } else if (action === 'announce-test') {
    // Même travail que « Envoyer un test » du dashboard (25/10), journal compris.
    const [file] = rest;
    if (!file) throw new Error('announce-test <annonce.json>');
    const a = announcementSchema.parse(read(file));
    if (values['dry-run']) console.log(`[essai] test « ${a.title} » → #staff-annonces-test`);
    else {
      const now = new Date();
      await db.transaction(async (tx) => {
        await enqueueBotEvent(
          tx,
          'announcement',
          { ...a, channel: 'staff-annonces-test', test: true, by: values.admin },
          now,
        );
        await tx.execute(sql`
          insert into announcement_tests (hash, tested_by, tested_at)
          values (${announcementHash(a)}, ${values.admin!}, ${now.toISOString()}::timestamptz)
          on conflict (hash) do update set tested_by = excluded.tested_by, tested_at = excluded.tested_at
        `);
        await tx.execute(sql`
          insert into moderation_log (admin_id, action, details, actor_role, target_type, created_at)
          values (${adminId}, 'admin_request', ${JSON.stringify({
            method: 'POST',
            route: '/admin/discord/announcements/test',
            body: a,
            status: 200,
            via: 'content-cli',
          })}::jsonb, 'admin', 'announcement', ${now.toISOString()}::timestamptz)
        `);
      });
      console.log(`Test « ${a.title} » envoyé vers #staff-annonces-test (${announcementHash(a)}).`);
    }
  } else {
    throw new Error('event <fichiers…> | season-quests <code> <fichier> | announce-test <fichier>');
  }
} finally {
  await pool.end();
}

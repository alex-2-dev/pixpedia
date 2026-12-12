import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { createDb, createSettings, enqueueBotEvent } from '@pixpedia/db';
import {
  announcementHash,
  announcementSchema,
  eventExportSchema,
  inviteCreateSchema,
  parseSeasonCardsCsv,
  seasonExportSchema,
} from '@pixpedia/shared';
import { generatorBody } from './routes/admin-seasons';
import { newInviteCode } from './routes/beta';
import { deleteEvent, importEvent } from './services/event-planner';
import {
  generateSeasonSet,
  importSeason,
  importSetCards,
  setSeasonEconomy,
  type SetGenerator,
} from './services/season-planner';

/**
 * Contenu préparé dans le dépôt, importé comme depuis le dashboard (même code, même journal),
 * sans toucher la base à la main :
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> event events/BETA-CHASSE.json …
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> event-list | event-delete CODE …
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> season-import seasons/S1-console-wars.json
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> season-cards S1 seasons/S1-ajouts.csv [--replace] [--dry-run]
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> season-quests S1 seasons/S1-console-wars.json
 *   tsx apps/api/src/content-cli.ts --admin <pseudo> announce-draft annonces/brouillons.json
 * Un événement importé est toujours un brouillon (liste de contrôle et 2 validations ensuite).
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    admin: { type: 'string' },
    'dry-run': { type: 'boolean' },
    uses: { type: 'string' },
    days: { type: 'string' },
    /** season-cards : remplace tout le set au lieu de le compléter. */
    replace: { type: 'boolean' },
    /** announce-publish : programmer (date ISO), 60 jours au plus comme le dashboard. */
    at: { type: 'string' },
  },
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
  } else if (action === 'event-list') {
    const { rows } = await db.execute<{
      code: string;
      name: string;
      status: string;
      starts_at: Date;
    }>(sql`select code, name, status, starts_at from events order by starts_at`);
    for (const r of rows) {
      console.log(`${r.code} · ${r.status} · ${new Date(r.starts_at).toISOString()} · ${r.name}`);
    }
  } else if (action === 'event-delete') {
    // Même travail que « Supprimer » du dashboard : brouillon ou prêt seulement.
    for (const code of rest) {
      if (values['dry-run']) console.log(`[essai] suppression de ${code}`);
      else {
        await deleteEvent(db, adminId, code);
        console.log(`Événement ${code} supprimé.`);
      }
    }
  } else if (action === 'season-import') {
    // Même travail que « Importer » de l'onglet Saisons : brouillon, set généré si vide.
    const [file] = rest;
    if (!file) throw new Error('season-import <saison.json>');
    const data = seasonExportSchema.parse(read(file));
    if (values['dry-run']) console.log(`[essai] ${data.code} · ${data.name}`);
    else {
      const settings = createSettings(db, 0);
      const { season, missing } = await importSeason(db, data, adminId);
      const rules = generatorBody.safeParse(data.rules);
      if (!data.set.length && rules.success) {
        await generateSeasonSet(db, settings, season.code, rules.data as SetGenerator, adminId);
      }
      console.log(
        `Saison ${season.code} importée (brouillon)${missing.length ? `, jeux absents : ${missing.join(', ')}` : ''}.`,
      );
    }
  } else if (action === 'season-cards') {
    // Import en masse des cartes d'un set (12/12) : CSV igdb_id;rarete;faction;nom.
    const [code, file] = rest;
    if (!code || !file)
      throw new Error('season-cards <code> <fichier.csv> [--replace] [--dry-run]');
    const text = readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), 'utf8');
    const parsed = parseSeasonCardsCsv(text);
    for (const e of parsed.errors) console.log(`Ligne ${e.line} : ${e.message}`);
    if (parsed.errors.length) throw new Error(`${parsed.errors.length} ligne(s) à corriger.`);
    const r = await importSetCards(db, code, parsed.rows, {
      mode: values.replace ? 'replace' : 'add',
      dryRun: !!values['dry-run'],
      adminId,
    });
    if (r.missing.length) console.log(`Jeux sans carte dans la série : ${r.missing.join(', ')}`);
    for (const b of r.badFaction)
      console.log(`Jeu ${b.gameId} : faction inconnue « ${b.faction} »`);
    for (const n of r.renamed)
      console.log(
        `Jeu ${n.gameId} : « ${n.file} » dans le fichier, « ${n.catalogue} » au catalogue`,
      );
    const blocked = r.missing.length > 0 || r.badFaction.length > 0;
    console.log(
      `${values['dry-run'] || blocked ? '[rien d’écrit] ' : ''}Saison ${code} : ${r.before} → ${r.after} cartes (${r.added} ajoutées, ${r.updated} modifiées).` +
        (blocked ? ' Corriger les erreurs ci-dessus.' : ''),
    );
    if (blocked) process.exitCode = 1;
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
  } else if (action === 'announce-publish') {
    // Même travail que « Publier » du dashboard : seulement une version déjà testée.
    const [file] = rest;
    if (!file) throw new Error('announce-publish <annonce.json>');
    const a = announcementSchema.parse(read(file));
    const hash = announcementHash(a);
    const { rows } = await db.execute(sql`select 1 from announcement_tests where hash = ${hash}`);
    if (!rows.length) throw new Error('announcement_test_required : envoie d’abord un test');
    const at = values.at ? new Date(values.at) : undefined;
    if (at && (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 60 * 86_400_000)) {
      throw new Error('--at : date ISO dans les 60 prochains jours');
    }
    if (values['dry-run']) {
      console.log(`[essai] « ${a.title} » → #annonces ${at ? at.toISOString() : 'tout de suite'}`);
    } else {
      const now = new Date();
      await db.transaction(async (tx) => {
        await enqueueBotEvent(
          tx,
          'announcement',
          { ...a, channel: 'annonces', by: values.admin },
          now,
          undefined,
          at,
        );
        // Comme le dashboard : le brouillon publié quitte la liste.
        await tx.execute(sql`delete from announcement_drafts where title = ${a.title}`);
        await tx.execute(sql`
          insert into moderation_log (admin_id, action, details, actor_role, target_type, created_at)
          values (${adminId}, 'admin_request', ${JSON.stringify({
            method: 'POST',
            route: '/admin/discord/announcements',
            body: a,
            status: 200,
            via: 'content-cli',
          })}::jsonb, 'admin', 'announcement', ${now.toISOString()}::timestamptz)
        `);
      });
      console.log(
        `« ${a.title} » ${at ? `programmée le ${at.toISOString()}` : 'publiée'} vers #annonces.`,
      );
    }
  } else if (action === 'announce-cancel') {
    // Même travail que « Annuler » du dashboard : seulement une annonce pas encore envoyée.
    const id = Number(rest[0]);
    if (!Number.isInteger(id)) throw new Error('announce-cancel <id de l’annonce programmée>');
    const { rows } = await db.execute<{ title: string }>(sql`
      select payload->>'title' as title from bot_webhooks
      where id = ${id} and event = 'announcement' and sent_at is null
    `);
    if (!rows[0]) throw new Error('announcement_not_found : déjà envoyée ou inconnue');
    if (values['dry-run']) console.log(`[essai] annulation de « ${rows[0].title} »`);
    else {
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.execute(sql`delete from bot_webhooks where id = ${id} and sent_at is null`);
        await tx.execute(sql`
          insert into moderation_log (admin_id, action, details, actor_role, target_type, created_at)
          values (${adminId}, 'admin_request', ${JSON.stringify({
            method: 'POST',
            route: `/admin/discord/announcements/${id}/cancel`,
            status: 200,
            via: 'content-cli',
          })}::jsonb, 'admin', 'announcement', ${now.toISOString()}::timestamptz)
        `);
      });
      console.log(`« ${rows[0].title} » annulée.`);
    }
  } else if (action === 'announce-draft') {
    // Brouillons d'annonces (01/11) : même travail que « Enregistrer en brouillon » du
    // dashboard. Fichier : une annonce, ou une liste, chacune avec `flags` (lots à ouvrir).
    const [file] = rest;
    if (!file) throw new Error('announce-draft <brouillons.json>');
    const raw = read(file);
    const list = (Array.isArray(raw) ? raw : [raw]).map((x) => {
      const { flags, ...a } = x as { flags?: string[] };
      return { ...announcementSchema.parse(a), flags: flags ?? [] };
    });
    for (const d of list) {
      if (values['dry-run']) {
        console.log(`[essai] brouillon « ${d.title} » (${d.body.length} caractères)`);
        continue;
      }
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.execute(sql`
          insert into announcement_drafts (title, body, image_url, button, mention, everyone, flags, updated_by)
          values (${d.title}, ${d.body}, ${d.imageUrl}, ${d.button ? JSON.stringify(d.button) : null}::jsonb,
            ${d.mention}, ${d.everyone}, ${sql.param(d.flags)}::text[], ${values.admin})
        `);
        await tx.execute(sql`
          insert into moderation_log (admin_id, action, details, actor_role, target_type, created_at)
          values (${adminId}, 'admin_request', ${JSON.stringify({
            method: 'POST',
            route: '/admin/discord/announcements/drafts',
            body: { title: d.title, flags: d.flags },
            status: 200,
            via: 'content-cli',
          })}::jsonb, 'admin', 'announcement', ${now.toISOString()}::timestamptz)
        `);
      });
      console.log(`Brouillon « ${d.title} » enregistré.`);
    }
  } else if (action === 'invite') {
    // Même travail que « Créer un code » du dashboard (page Bêta), journal compris.
    const opts = inviteCreateSchema.parse({
      maxUses: Number(values.uses ?? 1),
      days: values.days ? Number(values.days) : undefined,
      note: rest.join(' ') || undefined,
    });
    const code = newInviteCode();
    if (values['dry-run']) console.log(`[essai] code ${code}`, opts);
    else {
      await db.execute(sql`
        insert into invite_codes (code, max_uses, expires_at, note, created_by)
        values (${code}, ${opts.maxUses},
          ${opts.days ? new Date(Date.now() + opts.days * 86_400_000).toISOString() : null}::timestamptz,
          ${opts.note ?? null}, ${adminId})
      `);
      await db.execute(sql`
        insert into moderation_log (admin_id, action, details, actor_role, target_type, target_id)
        values (${adminId}, 'admin_request', ${JSON.stringify({
          method: 'POST',
          route: '/admin/invites',
          body: opts,
          status: 201,
          via: 'content-cli',
        })}::jsonb, 'admin', 'invite', ${code})
      `);
      const base = (process.env.PUBLIC_URL ?? 'https://alex2-server.fr/pixpedia').replace(
        /\/$/,
        '',
      );
      console.log(
        `Code ${code} (${opts.maxUses} inscriptions${opts.days ? `, ${opts.days} jours` : ''})`,
      );
      console.log(`${base}/inscription?invitation=${code}`);
    }
  } else {
    throw new Error(
      'event <fichiers…> | season-quests <code> <fichier> | announce-test <fichier> | announce-publish <fichier> | invite [--uses N] [--days N] <note>',
    );
  }
} finally {
  await pool.end();
}

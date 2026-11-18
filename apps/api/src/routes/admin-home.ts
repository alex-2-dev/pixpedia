import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { parisDayKey, startOfParisDay } from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';

export interface AdminAlert {
  level: 'urgent' | 'warning' | 'info';
  text: string;
  to: string;
}

/**
 * Accueil du dashboard admin : chiffres du jour, alertes (cloche) et recherche globale (Ctrl+K).
 * Lecture seule, ouvert à tout le staff (`stats.read`).
 */
export const adminHomeRoutes: FastifyPluginAsync<{ db: Db; now: () => Date }> = async (
  app,
  { db, now },
) => {
  const guard = { preHandler: requireAdmin };

  async function alerts(t: Date): Promise<AdminAlert[]> {
    const out: AdminAlert[] = [];
    const { rows } = await db.execute<{
      urgent_reports: number;
      reports: number;
      to_confirm: number;
      seasons_not_ready: string | null;
      bot_last: Date | null;
      webhooks_failed: number;
      job_errors: number;
      disputes: number;
      blocked: number;
    }>(sql`
      select
        (select count(distinct game_id) from reports where status = 'open'
           and game_id in (select game_id from reports where status = 'open' group by game_id having count(*) >= 2))::int as urgent_reports,
        (select count(distinct game_id) from reports where status = 'open')::int as reports,
        (select count(*) from event_matches where entered_by is not null and confirmed_by is null and status <> 'cancelled')::int as to_confirm,
        (select string_agg(code, ', ') from seasons
           where status in ('draft', 'ready') and starts_at <= ${new Date(t.getTime() + 7 * 86_400_000)}) as seasons_not_ready,
        (select max(created_at) from bot_commands_log where status < 400) as bot_last,
        (select count(*) from bot_webhooks where sent_at is null and attempts >= 12)::int as webhooks_failed,
        (select count(*) from job_runs where status = 'error' and started_at > ${new Date(t.getTime() - 86_400_000)})::int as job_errors,
        (select count(*) from payments where status = 'disputed')::int as disputes,
        (select count(*) from users where payments_blocked_at is not null)::int as blocked
    `);
    const r = rows[0]!;
    if (r.urgent_reports) {
      out.push({
        level: 'urgent',
        text: `${r.urgent_reports} jeu(x) signalé(s) plusieurs fois`,
        to: '/moderation',
      });
    } else if (r.reports) {
      out.push({ level: 'info', text: `${r.reports} jeu(x) signalé(s)`, to: '/moderation' });
    }
    if (r.to_confirm) {
      out.push({
        level: 'warning',
        text: `${r.to_confirm} résultat(s) de match à confirmer`,
        to: '/evenements',
      });
    }
    if (r.seasons_not_ready) {
      out.push({
        level: 'urgent',
        text: `Saison pas prête à J−7 : ${r.seasons_not_ready}`,
        to: '/saisons',
      });
    }
    if (process.env.DISCORD_BOT_WEBHOOK_URL) {
      const last = r.bot_last ? new Date(r.bot_last).getTime() : 0;
      if (t.getTime() - last > 10 * 60_000)
        out.push({ level: 'warning', text: 'Bot Discord hors ligne', to: '/discord' });
    }
    if (r.webhooks_failed) {
      out.push({
        level: 'warning',
        text: `${r.webhooks_failed} webhook(s) du bot en échec`,
        to: '/discord',
      });
    }
    // Octets (chantier B) : contestation ouverte, ou compte bloqué (solde négatif, contestation).
    if (r.disputes) {
      out.push({
        level: 'urgent',
        text: `${r.disputes} contestation(s) de paiement en cours`,
        to: '/paiements',
      });
    }
    if (r.blocked) {
      out.push({
        level: 'warning',
        text: `${r.blocked} compte(s) aux paiements bloqués (solde d’Octets négatif ou contestation)`,
        to: '/paiements',
      });
    }
    if (r.job_errors) {
      out.push({
        level: 'warning',
        text: `${r.job_errors} tâche(s) planifiée(s) en erreur sur 24 h`,
        to: '/configuration',
      });
    }
    return out;
  }

  app.get('/admin/alerts', guard, async () => ({ alerts: await alerts(now()) }));

  app.get('/admin/home', guard, async () => {
    const t = now();
    const day = startOfParisDay(t);
    const { rows } = await db.execute<{
      active: number;
      created: number;
      packs: number;
      reports: number;
      quarantine: number;
      avatars: number;
      feedback: number;
      referrals: number;
    }>(sql`
      select
        (select count(*) from users where last_active_at >= ${day})::int as active,
        (select count(*) from users where created_at >= ${day})::int as created,
        (select count(*) from pack_openings where opened_at >= ${day})::int as packs,
        (select count(distinct game_id) from reports where status = 'open')::int as reports,
        (select count(*) from games where status = 'quarantine')::int as quarantine,
        (select count(*) from avatar_uploads where status = 'pending')::int as avatars,
        (select count(*) from feedback where status <> 'done')::int as feedback,
        (select count(*) from referrals where status = 'review')::int as referrals
    `);
    const { rows: season } = await db.execute<{
      code: string;
      name: string;
      status: string;
      play_ends_at: Date | null;
    }>(sql`
      select code, name, status, play_ends_at from seasons
      where status in ('scheduled', 'active', 'transition') order by starts_at desc limit 1
    `);
    const { rows: event } = await db.execute<{ code: string; name: string; status: string }>(sql`
      select code, name, status from events where status = 'active' order by starts_at desc limit 1
    `);
    const r = rows[0]!;
    const todo = [
      { label: 'Jeux signalés', count: r.reports, to: '/moderation' },
      { label: 'Jeux en quarantaine', count: r.quarantine, to: '/moderation' },
      { label: 'Photos de profil à valider', count: r.avatars, to: '/moderation' },
      { label: 'Retours de testeurs', count: r.feedback, to: '/beta' },
      { label: 'Parrainages à vérifier', count: r.referrals, to: '/joueurs' },
    ].filter((x) => x.count > 0);
    return {
      day: parisDayKey(t),
      activePlayers: r.active,
      newAccounts: r.created,
      packsOpened: r.packs,
      openReports: r.reports,
      season: season[0]
        ? {
            code: season[0].code,
            name: season[0].name,
            status: season[0].status,
            playEndsAt: season[0].play_ends_at,
          }
        : null,
      event: event[0] ?? null,
      alerts: await alerts(t),
      todo,
    };
  });

  /** Recherche globale : joueurs, cartes, saisons, événements, codes bêta (10 de chaque au plus). */
  app.get('/admin/search', guard, async (req, reply) => {
    const q = z.object({ q: z.string().trim().min(2).max(80) }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const term = q.data.q;
    const like = `%${term.toLowerCase().replace(/[%_\\]/g, '\\$&')}%`;
    const can = (p: string) =>
      req.staff && (req.staff.role === 'admin' || (req.staff.role === 'moderator' && p !== 'beta'));
    const hits: { kind: string; label: string; detail: string; to: string }[] = [];
    if (can('players')) {
      const { rows } = await db.execute<{
        id: number;
        username: string;
        email: string;
        role: string;
      }>(sql`
        select u.id, u.username, u.email, u.role from users u
        left join discord_links l on l.user_id = u.id
        left join twitch_links t on t.user_id = u.id
        where lower(u.username) like ${like} or lower(u.email) like ${like}
           or l.discord_id = ${term} or t.twitch_id = ${term}
        order by u.username limit 10
      `);
      for (const u of rows) {
        hits.push({
          kind: 'player',
          label: u.username,
          detail: `${u.email} · ${u.role}`,
          to: `/joueurs/${u.id}`,
        });
      }
    }
    if (req.staff?.role === 'admin') {
      const { rows: cards } = await db.execute<{
        id: number;
        name: string;
        rarity: string;
        game_id: number;
      }>(sql`
        select c.id, g.name, c.rarity, g.id as game_id from cards c join games g on g.id = c.game_id
        where c.series_id = (select max(id) from series) and px_unaccent(lower(g.name)) like px_unaccent(${like})
        order by g.prestige_score desc nulls last limit 10
      `);
      for (const c of cards) {
        hits.push({
          kind: 'card',
          label: c.name,
          detail: c.rarity,
          to: `/catalogue?jeu=${c.game_id}`,
        });
      }
      const { rows: seasons } = await db.execute<{
        code: string;
        name: string;
        status: string;
      }>(sql`
        select code, name, status from seasons where lower(code) like ${like} or lower(name) like ${like} limit 10
      `);
      for (const s of seasons)
        hits.push({
          kind: 'season',
          label: `${s.code} · ${s.name}`,
          detail: s.status,
          to: `/saisons?saison=${s.code}`,
        });
      const { rows: events } = await db.execute<{ code: string; name: string; status: string }>(sql`
        select code, name, status from events where lower(code) like ${like} or lower(name) like ${like} limit 10
      `);
      for (const e of events)
        hits.push({
          kind: 'event',
          label: e.name,
          detail: `${e.code} · ${e.status}`,
          to: `/evenements?evenement=${e.code}`,
        });
      const { rows: invites } = await db.execute<{
        code: string;
        uses: number;
        max_uses: number;
      }>(sql`
        select code, uses, max_uses from invite_codes where lower(code) like ${like} limit 10
      `);
      for (const i of invites)
        hits.push({
          kind: 'invite',
          label: i.code,
          detail: `${i.uses}/${i.max_uses} utilisés`,
          to: `/beta?code=${i.code}`,
        });
    }
    return { hits };
  });
};

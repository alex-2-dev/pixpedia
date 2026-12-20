import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from './client';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Webhooks du site vers le bot Discord (§25.3.4). Mis en file dans la transaction de l'action
 * (`enqueueBotEvent`), envoyés par le job `bot-webhooks` (`deliverBotWebhooks`), signés en
 * HMAC-SHA256 avec un horodatage contre le rejeu. Le bot vérifie avec `verifyBotSignature`.
 */
export const BOT_EVENTS = [
  'card_drop_hof',
  /** Boss final ou Full art révélé (le fil des drops du bot choisit lesquels annoncer). */
  'card_drop',
  /** Boss final ou Hall of Fame sorti de la forge (01/11), annoncé comme un tirage. */
  'card_forged',
  /** Set du classeur terminé. */
  'set_completed',
  /** Compte à rebours hebdomadaire de la saison en cours (#saison). */
  'season_countdown',
  'season_started',
  'season_ending',
  'match_soon',
  'rank_changed',
  'primary_changed',
  'sanction_applied',
  /** Annonce rédigée dans le dashboard (#annonces), envoyée à son heure. */
  'announcement',
  /** Retour du forum #bugs : statut changé dans le dashboard (tag du post, réponse dans le fil). */
  'feedback_status',
  /** Cartes reçues en don (joueur ou équipe, 12/12) : message privé au receveur. */
  'gift_received',
  /** Alerte de packs (20/12) : message privé, pour qui a activé les rappels Discord. */
  'pack_notice',
] as const;
export type BotEvent = (typeof BOT_EVENTS)[number];

/** Signature envoyée dans `X-Pixpedia-Signature` : HMAC de « horodatage.corps ». */
export function signBotPayload(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/**
 * Vérification côté bot : signature exacte (comparaison en temps constant) et horodatage de
 * moins de `toleranceSec` secondes (un webhook rejoué plus tard est refusé).
 */
export function verifyBotSignature(
  secret: string,
  o: { signature: string | undefined; timestamp: string | undefined; body: string },
  now: Date,
  toleranceSec = 300,
): boolean {
  if (!o.signature || !o.timestamp || !/^\d{1,13}$/.test(o.timestamp)) return false;
  const ts = Number(o.timestamp);
  if (Math.abs(now.getTime() / 1000 - ts) > toleranceSec) return false;
  const expected = Buffer.from(signBotPayload(secret, ts, o.body));
  const got = Buffer.from(o.signature);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

/**
 * Met un événement en file pour le bot. `dedupeKey` : un même événement (« match_soon:12 »)
 * n'est jamais mis en file deux fois.
 */
export async function enqueueBotEvent(
  db: Db | Tx,
  event: BotEvent,
  payload: Record<string, unknown>,
  now: Date,
  dedupeKey?: string,
  /** Envoi programmé (annonces) : l'événement part à cette heure, pas avant. */
  at?: Date,
) {
  const when = at && at > now ? at : now;
  await db.execute(sql`
    insert into bot_webhooks (event, payload, created_at, next_at, dedupe_key)
    values (${event}, ${JSON.stringify(payload)}::jsonb, ${when}, ${when}, ${dedupeKey ?? null})
    on conflict (dedupe_key) do nothing
  `);
}

/** Bot Discord branché (`DISCORD_BOT_WEBHOOK_URL`) : les annonces passent par lui, plus par les webhooks Discord. */
export const botConfigured = (env: NodeJS.ProcessEnv = process.env) =>
  !!env.DISCORD_BOT_WEBHOOK_URL && !!env.DISCORD_BOT_WEBHOOK_SECRET;

/** Au-delà, un webhook reste en échec (visible dans le back-office) et n'est plus réessayé. */
export const BOT_WEBHOOK_MAX_ATTEMPTS = 12;

/**
 * Envoie les webhooks en attente (job `bot-webhooks`, chaque minute). Sans adresse du bot,
 * rien ne part : la file attend. Échec : nouvel essai après 1, 2, 4… minutes (1 h au plus).
 * Les événements de plus de 24 h ne sont plus envoyés (une annonce en retard d'un jour n'a
 * plus de sens).
 */
export async function deliverBotWebhooks(
  db: Db,
  o: {
    url: string | undefined;
    secret: string | undefined;
    now: Date;
    fetch?: typeof fetch;
    batch?: number;
    dryRun?: boolean;
  },
) {
  if (!o.url || !o.secret) return 'skipped' as const;
  const fetcher = o.fetch ?? fetch;
  const { rows } = await db.execute<{
    id: number;
    event: string;
    payload: unknown;
    created_at: Date;
    attempts: number;
  }>(sql`
    select id, event, payload, created_at, attempts from bot_webhooks
    where sent_at is null and next_at <= ${o.now} and attempts < ${BOT_WEBHOOK_MAX_ATTEMPTS}
      and created_at > ${new Date(o.now.getTime() - 86_400_000)}
    order by id limit ${o.batch ?? 50}
  `);
  if (o.dryRun) return { pending: rows.length };
  let sent = 0;
  let failed = 0;
  for (const r of rows) {
    const body = JSON.stringify({
      id: Number(r.id),
      event: r.event,
      createdAt: new Date(r.created_at).toISOString(),
      data: r.payload,
    });
    const ts = Math.floor(o.now.getTime() / 1000);
    let error: string | null = null;
    try {
      const res = await fetcher(o.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-pixpedia-event': r.event,
          'x-pixpedia-timestamp': String(ts),
          'x-pixpedia-signature': signBotPayload(o.secret, ts, body),
        },
        body,
        // 30 s : le bot dessine parfois l'image de la carte avant de répondre (annonces de drops).
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) error = `HTTP ${res.status}`;
    } catch (err) {
      error = (err as Error).message;
    }
    if (!error) {
      sent++;
      await db.execute(
        sql`update bot_webhooks set sent_at = ${o.now}, last_error = null where id = ${r.id}`,
      );
    } else {
      failed++;
      const delayMin = Math.min(60, 2 ** r.attempts);
      await db.execute(sql`
        update bot_webhooks set attempts = attempts + 1, last_error = ${error.slice(0, 300)},
          next_at = ${new Date(o.now.getTime() + delayMin * 60_000)}
        where id = ${r.id}
      `);
    }
  }
  return { sent, failed };
}

/** Rappel 30 minutes avant chaque match d'un événement en cours (#événements), une fois. */
export async function enqueueMatchSoon(db: Db, now: Date, minutes = 30) {
  const { rows } = await db.execute<{
    id: number;
    code: string;
    name: string;
    phase: string;
    team_a: string;
    team_b: string;
    starts_at: Date;
  }>(sql`
    select m.id, e.code, e.name, m.phase, m.team_a, m.team_b, m.starts_at
    from event_matches m join events e on e.id = m.event_id
    where e.status = 'active' and m.status = 'scheduled'
      and m.starts_at > ${now} and m.starts_at <= ${new Date(now.getTime() + minutes * 60_000)}
  `);
  for (const m of rows) {
    await enqueueBotEvent(
      db,
      'match_soon',
      {
        event: m.code,
        eventName: m.name,
        matchId: m.id,
        phase: m.phase,
        teamA: m.team_a,
        teamB: m.team_b,
        startsAt: new Date(m.starts_at).toISOString(),
      },
      now,
      `match_soon:${m.id}`,
    );
  }
  return rows.length;
}

/**
 * Ménage (politique de confidentialité : journaux 30 jours au plus) : appels du bot et
 * webhooks et connexions de plus de 30 jours, délais de déliaison terminés depuis plus d'un
 * jour, sessions du dashboard expirées.
 */
export async function pruneBotData(db: Db, now: Date, cooldownDays = 30) {
  const month = new Date(now.getTime() - 30 * 86_400_000);
  const cooldown = new Date(now.getTime() - (cooldownDays + 1) * 86_400_000);
  await db.execute(sql`delete from bot_commands_log where created_at < ${month}`);
  await db.execute(sql`delete from bot_webhooks where created_at < ${month}`);
  await db.execute(sql`delete from link_cooldowns where unlinked_at < ${cooldown}`);
  await db.execute(sql`delete from login_events where created_at < ${month}`);
  // Sessions du dashboard expirées.
  await db.execute(sql`delete from admin_sessions where expires_at < ${now}`);
}

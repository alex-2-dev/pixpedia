import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { health, recordError } from './bot';
import { DropFeedLimiter, handleEvent, type EventTarget, type GameEvent } from './events';
import { verifySignature } from './signature';

/**
 * Petit serveur HTTP du bot (réseau Docker interne) :
 * - `POST /webhooks` : événements du jeu, signature HMAC vérifiée ;
 * - `/control/*` : API de contrôle pour le dashboard admin (jeton), même travail que les
 *   commandes staff (`/setup-serveur`, `/roles-sync`, `/bot-etat`).
 */
export interface ControlTarget {
  latencyMs(): number | null;
  guildName(): string | null;
  setup(
    mode: 'preview' | 'apply',
    prune: boolean,
  ): Promise<{ changes: unknown[]; summary: string }>;
  /** Ce Discord est-il membre du serveur (message de l'accueil) ? */
  isMember(discordId: string): Promise<boolean>;
  syncRoles(discordId: string): Promise<boolean>;
  syncAllRoles(): Promise<number>;
  /** Historique des salons de retours renvoyé au jeu (bouton du dashboard, 31/10). */
  feedbackBackfill(): Promise<{ feedback: number; messages: number; channels: string[] }>;
}

export interface HttpConfig {
  webhookSecret: string;
  controlToken: string;
  now?: () => Date;
}

async function readBody(req: IncomingMessage, max = 256_000): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > max) throw new Error('corps trop grand');
  }
  return body;
}

const sha = (s: string) => createHash('sha256').update(s).digest();
const json = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
};

export function createHttpServer(
  cfg: HttpConfig,
  events: EventTarget,
  control: ControlTarget,
  feed = new DropFeedLimiter(6),
): Server {
  const expected = cfg.controlToken ? sha(cfg.controlToken) : null;
  const authorized = (req: IncomingMessage) => {
    const h = req.headers.authorization ?? '';
    return !!expected && h.startsWith('Bearer ') && timingSafeEqual(sha(h.slice(7)), expected);
  };
  /** Événements déjà reçus (500 derniers) : résultat, ou traitement en cours. */
  const handled = new Map<number, Promise<string>>();
  return createServer((req, res) => {
    void (async () => {
      try {
        const path = (req.url ?? '').split('?')[0] ?? '';
        if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true });
        if (req.method === 'POST' && path === '/webhooks') {
          const body = await readBody(req);
          const ok = verifySignature(
            cfg.webhookSecret,
            {
              signature: req.headers['x-pixpedia-signature'] as string | undefined,
              timestamp: req.headers['x-pixpedia-timestamp'] as string | undefined,
              body,
            },
            cfg.now?.() ?? new Date(),
          );
          if (!ok) {
            health.webhooks.rejected++;
            return json(res, 401, { error: 'bad_signature' });
          }
          health.webhooks.received++;
          const event = JSON.parse(body) as GameEvent;
          // Traité avant de répondre : un échec côté Discord fait réessayer le jeu plus tard.
          // Un même événement n'est jamais annoncé deux fois (01/11) : si le jeu le renvoie
          // parce que la réponse a tardé (image de carte longue à dessiner), on rend le
          // résultat du premier envoi, terminé ou en cours.
          let run = handled.get(event.id);
          if (!run) {
            run = handleEvent(events, event, feed);
            handled.set(event.id, run);
            if (handled.size > 500) handled.delete(handled.keys().next().value!);
            // Un échec libère l'événement : le prochain envoi du jeu le retente.
            run.catch(() => handled.delete(event.id));
          }
          const result = await run;
          return json(res, 200, { ok: true, result });
        }
        if (path.startsWith('/control/')) {
          if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
          if (req.method === 'GET' && path === '/control/health') {
            return json(res, 200, {
              online: control.latencyMs() !== null,
              latencyMs: control.latencyMs(),
              guild: control.guildName(),
              uptimeSec: Math.round((Date.now() - health.startedAt) / 1000),
              lastErrors: health.lastErrors.slice(0, 10),
              recentCommands: health.recentCommands.slice(0, 20),
            });
          }
          const member = /^\/control\/member\/(\d{1,20})$/.exec(path);
          if (req.method === 'GET' && member) {
            return json(res, 200, { member: await control.isMember(member[1]!) });
          }
          const body = req.method === 'POST' ? JSON.parse((await readBody(req)) || '{}') : {};
          if (req.method === 'POST' && path === '/control/setup') {
            const mode = body.mode === 'apply' ? 'apply' : 'preview';
            return json(res, 200, await control.setup(mode, body.prune === true));
          }
          if (req.method === 'POST' && path === '/control/feedback-backfill') {
            return json(res, 200, await control.feedbackBackfill());
          }
          if (req.method === 'POST' && path === '/control/roles-sync') {
            if (typeof body.discordId === 'string') {
              return json(res, 200, { synced: (await control.syncRoles(body.discordId)) ? 1 : 0 });
            }
            return json(res, 200, { synced: await control.syncAllRoles() });
          }
        }
        return json(res, 404, { error: 'not_found' });
      } catch (err) {
        recordError((err as Error).message);
        if (!res.headersSent) json(res, 500, { error: 'bot_error' });
      }
    })();
  });
}

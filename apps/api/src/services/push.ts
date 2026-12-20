import webpush, { WebPushError } from 'web-push';
import { inArray } from 'drizzle-orm';
import { pushSubscriptions, type Db } from '@pixpedia/db';
import { isPushEndpoint } from '@pixpedia/shared';

/**
 * Notifications du téléphone et de l'ordinateur (Web Push, 20/12). Clés `VAPID_PUBLIC_KEY` et
 * `VAPID_PRIVATE_KEY` dans l'environnement ; sans elles, tout est coupé (dev, bêta).
 */
export interface PushMessage {
  title: string;
  body: string;
  /** Page du jeu ouverte au toucher. */
  path: string;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushGateway {
  publicKey: string;
  /** `gone` : l'appareil a retiré l'autorisation, son adresse est à effacer. */
  send(target: PushTarget, message: PushMessage): Promise<'sent' | 'gone' | 'failed'>;
}

export function pushFromEnv(env: NodeJS.ProcessEnv): PushGateway | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return {
    publicKey,
    async send(t, message) {
      if (!isPushEndpoint(t.endpoint)) return 'gone';
      try {
        await webpush.sendNotification(
          { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
          JSON.stringify(message),
          {
            vapidDetails: { subject: 'https://pixpedia.fr', publicKey, privateKey },
            // Téléphone éteint : au-delà de 3 h, l'alerte n'a plus d'intérêt.
            TTL: 3 * 3600,
            topic: 'packs',
            timeout: 10_000,
          },
        );
        return 'sent';
      } catch (err) {
        if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410))
          return 'gone';
        // Jamais l'adresse de l'appareil dans les journaux.
        console.warn(
          `[push] envoi refusé : ${err instanceof WebPushError ? err.statusCode : (err as Error).message}`,
        );
        return 'failed';
      }
    },
  };
}

/** Envoie à tous les appareils d'un joueur et efface ceux qui ne répondent plus. */
export async function pushToUser(
  db: Db,
  gateway: PushGateway,
  targets: readonly (PushTarget & { id: number })[],
  message: PushMessage,
): Promise<number> {
  const results = await Promise.all(targets.map((t) => gateway.send(t, message)));
  const gone = targets.filter((_, i) => results[i] === 'gone').map((t) => t.id);
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  return results.filter((r) => r === 'sent').length;
}

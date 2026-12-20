import { api } from './api';
import { isIos, standalone } from './install';

/**
 * Notifications de cet appareil (Web Push, 20/12). L'autorisation est toujours demandée après un
 * appui du joueur. Sur iPhone, Apple les réserve aux applis posées sur l'écran d'accueil.
 */
export type PushSupport = 'ok' | 'ios-install' | 'none';

export function pushSupport(): PushSupport {
  if (isIos() && !standalone()) return 'ios-install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
    ? 'ok'
    : 'none';
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

const save = (sub: PushSubscription) => {
  const { keys } = sub.toJSON();
  return api('/me/push', {
    method: 'PUT',
    body: { endpoint: sub.endpoint, p256dh: keys?.p256dh, auth: keys?.auth },
  });
};

/** Les notifications sont-elles actives sur cet appareil ? */
export async function pushEnabled(): Promise<boolean> {
  return (
    pushSupport() === 'ok' &&
    Notification.permission === 'granted' &&
    (await currentSubscription()) !== null
  );
}

/** Appareil déjà activé : il suit le compte connecté (changement de compte lié). */
export async function syncPush(): Promise<void> {
  if (!(await pushEnabled())) return;
  const sub = await currentSubscription();
  if (sub) await save(sub);
}

const keyBytes = (key: string) => {
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** Demande l'autorisation et inscrit l'appareil. `denied` : refusé dans le navigateur. */
export async function enablePush(publicKey: string): Promise<'on' | 'denied'> {
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, no) =>
      setTimeout(() => no(new Error('Recharge la page puis réessaie.')), 8000),
    ),
  ]);
  // Ancienne inscription (autre clé) : on repart d'une neuve.
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  await save(sub);
  return 'on';
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/me/push', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(
    () => undefined,
  );
  await sub.unsubscribe();
}

export async function testPush(): Promise<void> {
  const sub = await currentSubscription();
  if (sub) await api('/me/push/test', { method: 'POST', body: { endpoint: sub.endpoint } });
}

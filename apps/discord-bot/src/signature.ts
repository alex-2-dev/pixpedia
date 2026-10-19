import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Webhooks du jeu : signature `sha256=` HMAC de « horodatage.corps » (secret partagé
 * `DISCORD_BOT_WEBHOOK_SECRET`), comparée en temps constant, horodatage de moins de 5 minutes
 * (un webhook rejoué plus tard est refusé). Même règle que `verifyBotSignature` côté jeu.
 */
export function signPayload(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function verifySignature(
  secret: string,
  o: { signature: string | undefined; timestamp: string | undefined; body: string },
  now: Date,
  toleranceSec = 300,
): boolean {
  if (!secret || !o.signature || !o.timestamp || !/^\d{1,13}$/.test(o.timestamp)) return false;
  const ts = Number(o.timestamp);
  if (Math.abs(now.getTime() / 1000 - ts) > toleranceSec) return false;
  const expected = Buffer.from(signPayload(secret, ts, o.body));
  const got = Buffer.from(o.signature);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Jeton de confirmation d'une action sensible (04/12, acceptation d'un échange à haute valeur).
 * Signé avec le jeton de session (HMAC, rien en base), lié au joueur, à l'action et à l'heure
 * d'émission. Valable de `MIN_MS` (pas de clic réflexe ni de rejeu immédiat par un script) à
 * `MAX_MS` après son émission.
 */
export const CONFIRM_MIN_MS = 2_000;
export const CONFIRM_MAX_MS = 10 * 60_000;

const sign = (session: string, scope: string, issuedAt: number) =>
  createHmac('sha256', session)
    .update(`pixpedia:confirm:v1:${scope}:${issuedAt}`)
    .digest('base64url');

export function issueConfirm(session: string, scope: string, now: Date): string {
  const t = now.getTime();
  return `${t}.${sign(session, scope, t)}`;
}

export type ConfirmCheck = 'ok' | 'too_soon' | 'invalid';

export function checkConfirm(
  session: string,
  scope: string,
  token: string,
  now: Date,
): ConfirmCheck {
  const [ts, mac] = token.split('.');
  const issuedAt = Number(ts);
  if (!mac || !Number.isSafeInteger(issuedAt)) return 'invalid';
  const want = Buffer.from(sign(session, scope, issuedAt));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return 'invalid';
  const age = now.getTime() - issuedAt;
  if (age < 0 || age > CONFIRM_MAX_MS) return 'invalid';
  return age < CONFIRM_MIN_MS ? 'too_soon' : 'ok';
}

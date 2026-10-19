import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { loginEvents, type Db } from '@pixpedia/db';
import { trustedClientIp } from '../client-ip';

/** Navigateur abrégé (« Firefox · Android ») : assez pour reconnaître un appareil, pas plus. */
export function shortAgent(ua: string | undefined): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Autre';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Autre';
  return `${browser} · ${os}`;
}

/** Note une connexion au jeu (30 jours, ménage par le job `bot-webhooks`). Jamais bloquant. */
export async function recordLogin(
  db: Db,
  req: FastifyRequest,
  userId: number,
  method: 'password' | 'discord' | 'twitch' | 'switch',
  now: Date,
) {
  const ip = trustedClientIp(req);
  await db
    .insert(loginEvents)
    .values({
      userId,
      method,
      ipHash: createHash('sha256')
        .update(`${process.env.SESSION_SECRET ?? 'pixpedia'}:login:${ip}`)
        .digest('hex')
        .slice(0, 16),
      userAgent: shortAgent(req.headers['user-agent']),
      createdAt: now,
    })
    .catch((err) => req.log.error(err, 'journal des connexions'));
}

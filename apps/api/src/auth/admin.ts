import { createHash, randomBytes } from 'node:crypto';
import { BlockList, isIPv4 } from 'node:net';
import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { trustedClientIp } from '../client-ip';
import { adminSessions, users, type Db } from '@pixpedia/db';
import {
  ADMIN_SESSION_HOURS,
  REAUTH_SECONDS,
  can,
  isStaff,
  needsReauth,
  permissionFor,
  type StaffRole,
} from '@pixpedia/shared';

/**
 * Dashboard admin (partie B) : session à part de celle du jeu (cookie `pixpedia_admin`, limité
 * aux routes `/api/admin`), 8 h, valable seulement après la double authentification. Un seul
 * hook garde **toutes** les routes `/admin/*` : session, adresse, droit du rôle
 * (`permissionFor`, refus par défaut), code récent pour les actions sensibles. Chaque requête
 * qui modifie quelque chose est journalisée dans `moderation_log`.
 */
export const ADMIN_COOKIE = 'pixpedia_admin';

export interface StaffUser {
  id: number;
  username: string;
  role: StaffRole;
  sessionHash: string;
  reauthAt: Date | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    staff: StaffUser | null;
  }
  interface FastifyContextConfig {
    /** Route admin hors du journal automatique (elle journalise elle-même). */
    auditSelf?: boolean;
  }
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const ipHash = (ip: string) =>
  createHash('sha256')
    .update(`${process.env.SESSION_SECRET ?? 'pixpedia'}:admin:${ip}`)
    .digest('hex')
    .slice(0, 24);

/** Adresse du client : l'en-tête de Cloudflare seulement s'il vient de notre Nginx. */
export const clientAddress = (req: FastifyRequest) => trustedClientIp(req);

export const adminCookiePath = (cookiePath: string) => `${cookiePath.replace(/\/$/, '')}/api/admin`;

/** Session pas encore passée par la double authentification : 10 minutes. */
export const UNVERIFIED_MINUTES = 10;

export async function createAdminSession(db: Db, userId: number, ip: string, now: Date) {
  const token = randomBytes(32).toString('base64url');
  // Les sessions non vérifiées d'avant ne servent plus (une seule tentative en cours).
  await db
    .delete(adminSessions)
    .where(and(eq(adminSessions.userId, userId), isNull(adminSessions.verifiedAt)));
  const expiresAt = new Date(now.getTime() + UNVERIFIED_MINUTES * 60_000);
  await db.insert(adminSessions).values({
    tokenHash: hash(token),
    userId,
    createdAt: now,
    expiresAt,
    ipHash: ipHash(ip),
  });
  return { token, expiresAt, tokenHash: hash(token) };
}

/** Session admin du cookie (vérifiée ou non) avec son compte, sinon `null`. */
export async function findAdminSession(db: Db, token: string | undefined, now: Date) {
  if (!token) return null;
  const [row] = await db
    .select({
      tokenHash: adminSessions.tokenHash,
      userId: users.id,
      username: users.username,
      role: users.role,
      verifiedAt: adminSessions.verifiedAt,
      reauthAt: adminSessions.reauthAt,
      expiresAt: adminSessions.expiresAt,
    })
    .from(adminSessions)
    .innerJoin(users, eq(users.id, adminSessions.userId))
    .where(
      and(
        eq(adminSessions.tokenHash, hash(token)),
        gt(adminSessions.expiresAt, now),
        isNull(users.bannedAt),
      ),
    );
  if (!row || !isStaff(row.role)) return null;
  return row;
}

/** Double authentification réussie : la session vaut 8 h à partir de maintenant. */
export async function markVerified(db: Db, tokenHash: string, now: Date) {
  await db
    .update(adminSessions)
    .set({
      verifiedAt: now,
      reauthAt: now,
      expiresAt: new Date(now.getTime() + ADMIN_SESSION_HOURS * 3_600_000),
    })
    .where(and(eq(adminSessions.tokenHash, tokenHash), isNull(adminSessions.verifiedAt)));
}

/** Toutes les autres sessions du compte sont fermées (enrôlement, changement de rôle). */
export async function closeOtherSessions(db: Db, userId: number, keepHash: string | null) {
  await db
    .delete(adminSessions)
    .where(
      keepHash
        ? and(eq(adminSessions.userId, userId), sql`${adminSessions.tokenHash} <> ${keepHash}`)
        : eq(adminSessions.userId, userId),
    );
}

export async function markReauth(db: Db, tokenHash: string, now: Date) {
  await db
    .update(adminSessions)
    .set({ reauthAt: now })
    .where(and(eq(adminSessions.tokenHash, tokenHash), isNotNull(adminSessions.verifiedAt)));
}

/** Adresses autorisées (`ADMIN_ALLOWED_IPS`, IP ou CIDR) ; vide = toutes. */
function allowList(spec: string | undefined) {
  const items = (spec ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!items.length) return null;
  const list = new BlockList();
  for (const raw of items) {
    const [addr, bits] = raw.split('/');
    const type = isIPv4(addr!) ? 'ipv4' : 'ipv6';
    if (bits) list.addSubnet(addr!, Number(bits), type);
    else list.addAddress(addr!, type);
  }
  return list;
}

/** Champs jamais écrits au journal. */
const SECRET_KEYS = /password|code|token|secret|totp/i;
function redact(value: unknown, depth = 0): unknown {
  if (depth > 3 || value === null || typeof value !== 'object') {
    return typeof value === 'string' && value.length > 300 ? `${value.slice(0, 300)}…` : value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [
      k,
      SECRET_KEYS.test(k) ? '***' : redact(v, depth + 1),
    ]),
  );
}

export const adminGuardPlugin = fp<{ db: Db; now: () => Date; allowedIps?: string }>(
  async (app, { db, now, allowedIps }) => {
    const allowed = allowList(allowedIps ?? process.env.ADMIN_ALLOWED_IPS);
    app.decorateRequest('staff', null);

    app.addHook('onRequest', async (req, reply) => {
      const path = req.url.split('?')[0]!;
      if (!path.startsWith('/admin/') && path !== '/admin') return;
      // La session de jeu ne donne jamais accès au dashboard.
      req.user = null;
      if (allowed) {
        const ip = clientAddress(req);
        if (!allowed.check(ip, isIPv4(ip) ? 'ipv4' : 'ipv6')) {
          return reply.code(403).send({ error: 'admin_ip_forbidden' });
        }
      }
      if (path.startsWith('/admin/auth/')) return;
      const t = now();
      const s = await findAdminSession(db, req.cookies[ADMIN_COOKIE], t);
      if (!s || !s.verifiedAt) return reply.code(401).send({ error: 'admin_unauthenticated' });
      const route = req.routeOptions.url ?? path;
      const permission = permissionFor(req.method, route);
      if (!permission || !can(s.role, permission)) {
        return reply.code(403).send({ error: 'forbidden', permission });
      }
      if (
        needsReauth(req.method, route) &&
        (!s.reauthAt || t.getTime() - s.reauthAt.getTime() > REAUTH_SECONDS * 1000)
      ) {
        return reply.code(403).send({ error: 'reauth_required' });
      }
      req.staff = {
        id: s.userId,
        username: s.username,
        role: s.role as StaffRole,
        sessionHash: s.tokenHash,
        reauthAt: s.reauthAt,
      };
      // Les routes existantes lisent `req.user` : c'est le compte staff.
      req.user = { id: s.userId, username: s.username, role: s.role };
    });

    // Journal automatique : toute requête admin qui modifie quelque chose, et les exports.
    app.addHook('onResponse', async (req, reply) => {
      if (!req.staff || req.routeOptions.config?.auditSelf) return;
      const route = req.routeOptions.url ?? req.url;
      const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
      if (!isWrite && !needsReauth(req.method, route)) return;
      const params = (req.params ?? {}) as Record<string, string>;
      const [targetType, targetId] = Object.entries(params)[0] ?? [null, null];
      await db
        .execute(
          sql`
        insert into moderation_log (admin_id, action, details, actor_role, target_type, target_id, ip_hash, created_at)
        values (${req.staff.id}, 'admin_request', ${JSON.stringify({
          method: req.method,
          route,
          params,
          query: redact(req.query),
          body: redact(req.body),
          status: reply.statusCode,
        })}::jsonb, ${req.staff.role}, ${targetType}, ${targetId === null ? null : String(targetId)},
          ${ipHash(clientAddress(req))}, ${now()})
      `,
        )
        .catch((err) => req.log.error(err, 'journal admin'));
    });
  },
);

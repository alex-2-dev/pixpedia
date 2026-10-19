import { createHash, timingSafeEqual } from 'node:crypto';
import { BlockList, isIPv4 } from 'node:net';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { botCommandsLog, type Db, type Settings } from '@pixpedia/db';
import { ApiError, sendInvalid } from '../errors';
import {
  botAccounts,
  botCardSearch,
  botDiscordOfUser,
  botReminders,
  botLeaderboard,
  botOpenPredictions,
  botPacks,
  botProfile,
  botRoles,
  botSeason,
  renderCardData,
  setBotActive,
} from '../services/bot-api';
import { setPrimary } from '../services/linked-accounts';
import { renderPng, type RenderConfig } from '../services/render';

export interface InternalConfig {
  /** Jeton de service du bot (`DISCORD_BOT_TOKEN_INTERNAL`) ; sans lui, tout est refusé. */
  token: string | undefined;
  /** Adresses ou réseaux autorisés (`INTERNAL_ALLOWED_IPS`, ex. « 172.18.0.0/16,127.0.0.1 »). */
  allowedIps: string;
  render: RenderConfig;
}

export function internalConfigFromEnv(env: NodeJS.ProcessEnv): InternalConfig {
  return {
    token: env.DISCORD_BOT_TOKEN_INTERNAL || undefined,
    allowedIps: env.INTERNAL_ALLOWED_IPS ?? '127.0.0.1,::1',
    render: {
      url: env.RENDERER_URL || undefined,
      token: env.DISCORD_BOT_TOKEN_INTERNAL || undefined,
      webUrl: env.RENDER_WEB_URL || 'http://web/pixpedia',
      apiUrl: env.RENDER_API_URL || 'http://api:3014',
      cacheDir: env.RENDER_CACHE_DIR || '/tmp/pixpedia-render',
    },
  };
}

/** Liste d'adresses autorisées : IP seules ou réseaux en notation CIDR, v4 ou v6. */
export function allowList(spec: string): BlockList {
  const list = new BlockList();
  for (const raw of spec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [addr, bits] = raw.split('/');
    const type = isIPv4(addr!) ? 'ipv4' : 'ipv6';
    if (bits) list.addSubnet(addr!, Number(bits), type);
    else list.addAddress(addr!, type);
  }
  return list;
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/**
 * API interne du bot Discord (§25.3.4) : `/internal/discord/*`, jamais exposée par Nginx.
 * Triple garde : jeton de service (comparé en temps constant), adresse autorisée (connexion
 * directe, pas d'en-tête de proxy) et limite de débit. **Aucune route ne fait d'action de jeu**
 * (ni pack, ni échange, ni dépense) : lecture, compte actif du bot et compte principal.
 * Chaque appel est noté dans `bot_commands_log` (état du bot dans le back-office).
 */
export const internalDiscordRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  internal: InternalConfig;
  pack: { max: number; regenMs: number };
  now: () => Date;
}> = async (app, { db, settings, internal, pack, now }) => {
  const allowed = allowList(internal.allowedIps);
  const expected = internal.token ? sha(internal.token) : null;

  app.addHook('onRequest', async (req, reply) => {
    const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const type = isIPv4(remote) ? 'ipv4' : 'ipv6';
    if (!remote || !allowed.check(remote, type)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const header = req.headers.authorization ?? '';
    const given = header.startsWith('Bearer ') ? header.slice(7) : '';
    // Comparaison en temps constant sur des empreintes de même longueur.
    if (!expected || !given || !timingSafeEqual(sha(given), expected)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  app.addHook('onResponse', async (req, reply) => {
    const params = req.params as { discordId?: string } | undefined;
    await db
      .insert(botCommandsLog)
      .values({
        route: (req.routeOptions.url ?? req.url).slice(0, 120),
        discordId: params?.discordId ?? null,
        status: reply.statusCode,
        error: reply.statusCode >= 400 ? ((reply as { _error?: string })._error ?? null) : null,
        createdAt: now(),
      })
      .catch(() => undefined);
  });

  const limit = { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } };
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      (reply as { _error?: string })._error = err.code;
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };
  const discordParams = z.object({ discordId: z.string().regex(/^\d{1,20}$/) });
  const userParams = z.object({ userId: z.coerce.number().int().positive() });
  const parse = <T>(schema: z.ZodType<T>, value: unknown, reply: FastifyReply) => {
    const r = schema.safeParse(value);
    if (!r.success) {
      sendInvalid(reply, r.error);
      return null;
    }
    return r.data;
  };
  const wrap =
    <T>(fn: (req: FastifyRequest, reply: FastifyReply) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        return await fn(req, reply);
      } catch (err) {
        return fail(reply, err);
      }
    };

  app.get(
    '/internal/discord/accounts/:discordId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(discordParams, req.params, reply);
      return p && botAccounts(db, settings, p.discordId, now());
    }),
  );

  app.post(
    '/internal/discord/active/:discordId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(discordParams, req.params, reply);
      const b = parse(z.object({ userId: z.number().int().positive() }).strict(), req.body, reply);
      if (!p || !b) return reply;
      await setBotActive(db, p.discordId, b.userId, now());
      return botAccounts(db, settings, p.discordId, now());
    }),
  );

  app.post(
    '/internal/discord/primary/:discordId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(discordParams, req.params, reply);
      const b = parse(z.object({ userId: z.number().int().positive() }).strict(), req.body, reply);
      if (!p || !b) return reply;
      await setPrimary(db, settings, p.discordId, b.userId, now());
      return botAccounts(db, settings, p.discordId, now());
    }),
  );

  app.get(
    '/internal/discord/profile/:userId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(userParams, req.params, reply);
      return p && botProfile(db, settings, p.userId, now());
    }),
  );

  app.get(
    '/internal/discord/card/search',
    limit,
    wrap(async (req, reply) => {
      const q = parse(
        z.object({
          q: z.string().trim().min(1).max(80),
          userId: z.coerce.number().int().positive().optional(),
        }),
        req.query,
        reply,
      );
      return q && botCardSearch(db, q.q, q.userId ?? null);
    }),
  );

  app.get(
    '/internal/discord/packs/:userId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(userParams, req.params, reply);
      return p && botPacks(db, settings, p.userId, pack, now());
    }),
  );

  app.get(
    '/internal/discord/season/:userId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(userParams, req.params, reply);
      if (!p) return reply;
      return (
        (await botSeason(db, settings, p.userId, now())) ??
        reply.code(404).send({ error: 'no_season' })
      );
    }),
  );

  app.get(
    '/internal/discord/by-user/:userId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(userParams, req.params, reply);
      return p && botDiscordOfUser(db, p.userId);
    }),
  );

  app.get('/internal/discord/reminders', limit, async () => botReminders(db, settings, now()));

  app.get(
    '/internal/discord/leaderboard',
    limit,
    wrap(async (req, reply) => {
      const q = parse(
        z.object({ userId: z.coerce.number().int().positive().optional() }),
        req.query,
        reply,
      );
      return q && botLeaderboard(db, settings, q.userId ?? null, now());
    }),
  );

  app.get('/internal/discord/predictions/open', limit, async () => botOpenPredictions(db, now()));

  app.get(
    '/internal/discord/roles/:discordId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(discordParams, req.params, reply);
      return p && botRoles(db, settings, p.discordId, now());
    }),
  );

  // Images générées côté serveur (vrai composant carte, `resolveCardLayers`), en cache disque.
  // Les pages de rendu du front lisent leurs données par `render-data` (via le service de rendu).
  const renderLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const copyParams = z.object({ copyId: z.coerce.number().int().positive() });
  app.get(
    '/internal/discord/render-data/card/:copyId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(copyParams, req.params, reply);
      return p && renderCardData(db, p.copyId);
    }),
  );
  app.get(
    '/internal/discord/render-data/profile/:userId',
    limit,
    wrap(async (req, reply) => {
      const p = parse(userParams, req.params, reply);
      return p && botProfile(db, settings, p.userId, now());
    }),
  );
  const png = (reply: FastifyReply, buf: Buffer) =>
    reply.type('image/png').header('cache-control', 'private, max-age=300').send(buf);
  app.get(
    '/internal/discord/render/card/:copyId.png',
    renderLimit,
    wrap(async (req, reply) => {
      const p = parse(copyParams, req.params, reply);
      if (!p) return reply;
      const data = await renderCardData(db, p.copyId);
      return png(reply, await renderPng(internal.render, { kind: 'card', id: p.copyId }, data));
    }),
  );
  app.get(
    '/internal/discord/render/profile/:userId.png',
    renderLimit,
    wrap(async (req, reply) => {
      const p = parse(userParams, req.params, reply);
      if (!p) return reply;
      const data = await botProfile(db, settings, p.userId, now());
      return png(reply, await renderPng(internal.render, { kind: 'profile', id: p.userId }, data));
    }),
  );
};

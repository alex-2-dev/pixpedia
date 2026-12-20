import { createHash, timingSafeEqual } from 'node:crypto';
import { BlockList, isIPv4 } from 'node:net';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { botCommandsLog, verifyBotSignature, type Db, type Settings } from '@pixpedia/db';
import { ApiError, sendInvalid } from '../errors';
import { FEEDBACK_CHANNEL_NAMES, type FeedbackChannel } from '@pixpedia/shared';
import {
  botAccounts,
  botCardSearch,
  botDiscordOfUser,
  botReminders,
  botStockReminders,
  botLeaderboard,
  botOpenPredictions,
  botPacks,
  botProfile,
  botRoles,
  botSeason,
  renderCardData,
  setBotActive,
} from '../services/bot-api';
import { recordDiscordFeedback, recordDiscordFeedbackMessage } from '../services/feedback-discord';
import { setPrimary } from '../services/linked-accounts';
import { markProfileUsed } from '../services/quests';
import { currentRules } from '../services/discord-rules';
import { sendPackNotices } from '../services/pack-notices';
import type { PushGateway } from '../services/push';
import { renderPng, type RenderConfig } from '../services/render';

export interface InternalConfig {
  /** Jeton de service du bot (`DISCORD_BOT_TOKEN_INTERNAL`) ; sans lui, tout est refusé. */
  token: string | undefined;
  /** Adresses ou réseaux autorisés (`INTERNAL_ALLOWED_IPS`, ex. « 172.18.0.0/16,127.0.0.1 »). */
  allowedIps: string;
  render: RenderConfig;
  /** Secret HMAC partagé avec le bot (`DISCORD_BOT_WEBHOOK_SECRET`) : envois du bot signés. */
  webhookSecret?: string;
}

export function internalConfigFromEnv(env: NodeJS.ProcessEnv): InternalConfig {
  return {
    token: env.DISCORD_BOT_TOKEN_INTERNAL || undefined,
    allowedIps: env.INTERNAL_ALLOWED_IPS ?? '127.0.0.1,::1',
    webhookSecret: env.DISCORD_BOT_WEBHOOK_SECRET || undefined,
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
  push: PushGateway | null;
}> = async (app, { db, settings, internal, pack, now, push }) => {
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

  /**
   * Post du forum #bugs (retours D6) : en plus du jeton, le corps est signé (HMAC, même schéma
   * que les webhooks du site). Captures en base64, 5 Mo au plus chacune.
   */
  const feedbackBody = z
    .object({
      threadId: z.string().regex(/^\d{1,20}$/),
      title: z.string().trim().min(1).max(200),
      body: z.string().max(4000),
      tags: z.array(z.string().max(40)).max(10),
      discordId: z.string().regex(/^\d{1,20}$/),
      username: z.string().min(1).max(60),
      attachments: z
        .array(z.object({ name: z.string().max(200), mime: z.string().max(60), data: z.string() }))
        .max(10),
    })
    .extend({
      channel: z.enum(FEEDBACK_CHANNEL_NAMES as [FeedbackChannel, ...FeedbackChannel[]]).optional(),
      backfill: z.boolean().optional(),
    })
    .strict();
  app.post(
    '/internal/discord/feedback',
    { bodyLimit: 32 * 1024 * 1024, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    wrap(async (req, reply) => {
      const signed =
        !!internal.webhookSecret &&
        verifyBotSignature(
          internal.webhookSecret,
          {
            signature: req.headers['x-pixpedia-signature'] as string | undefined,
            timestamp: req.headers['x-pixpedia-timestamp'] as string | undefined,
            body: JSON.stringify(req.body),
          },
          now(),
        );
      if (!signed) return reply.code(401).send({ error: 'bad_signature' });
      const b = parse(feedbackBody, req.body, reply);
      if (!b) return reply;
      return recordDiscordFeedback(db, b, now());
    }),
  );

  /** Réponse dans la conversation d'un retour (31/10), signée comme les retours. */
  const feedbackMessageBody = z
    .object({
      rootId: z.string().regex(/^\d{1,20}$/),
      messageId: z.string().regex(/^\d{1,20}$/),
      discordId: z.string().regex(/^\d{1,20}$/),
      username: z.string().min(1).max(60),
      body: z.string().max(4000),
      attachments: z.array(z.string().max(200)).max(10),
    })
    .strict();
  app.post(
    '/internal/discord/feedback/message',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    wrap(async (req, reply) => {
      const signed =
        !!internal.webhookSecret &&
        verifyBotSignature(
          internal.webhookSecret,
          {
            signature: req.headers['x-pixpedia-signature'] as string | undefined,
            timestamp: req.headers['x-pixpedia-timestamp'] as string | undefined,
            body: JSON.stringify(req.body),
          },
          now(),
        );
      if (!signed) return reply.code(401).send({ error: 'bad_signature' });
      const b = parse(feedbackMessageBody, req.body, reply);
      if (!b) return reply;
      return recordDiscordFeedbackMessage(db, b, now());
    }),
  );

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
      const q = parse(
        z.object({
          by: z
            .string()
            .regex(/^\d{1,20}$/)
            .optional(),
        }),
        req.query,
        reply,
      );
      if (!p || !q) return reply;
      // Quête « utiliser /profil » (retours D3) : le membre qui a lancé la commande.
      if (q.by) await markProfileUsed(db, q.by, now());
      return botProfile(db, settings, p.userId, now());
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
  app.get('/internal/discord/reminders/stock', limit, async () =>
    botStockReminders(db, settings, pack, now()),
  );
  // Alertes de packs (20/12) : appelé par le job `pack-notices` du worker.
  app.post('/internal/pack-notices/run', limit, async () =>
    sendPackNotices({ db, settings, pack, now }, push),
  );
  // Règles du serveur en vigueur (dashboard, 25/10), lues par /setup-serveur.
  app.get('/internal/discord/rules', limit, async () => currentRules(db));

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

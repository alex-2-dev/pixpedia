import { randomInt } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Settings } from '@pixpedia/db';
import { CLAN_ROLES, clanCreateSchema, clanIdentitySchema, parisDayKey } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  cancelRequest,
  clanRanking,
  createClan,
  decideRequest,
  inviteToClan,
  joinClan,
  kickMember,
  leaveClan,
  listClans,
  myClan,
  openChest,
  publicClan,
  setRole,
  updateClan,
} from '../services/clans';
import { requireFlag } from './settings';

const tagParams = z.object({ tag: z.string().min(3).max(4) });
const userParams = z.object({ username: z.string().min(1).max(40) });

/** Clans (lot 5, `FEATURE_COMMUNITY`, spec §25.6). */
export const clanRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_COMMUNITY')];
  /** Exécute `run` et traduit les erreurs métier (`ApiError`) en réponse HTTP. */
  const handle = async (reply: FastifyReply, run: () => Promise<unknown>) => {
    try {
      return (await run()) ?? { ok: true };
    } catch (err) {
      if (err instanceof ApiError) {
        return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
      }
      throw err;
    }
  };

  app.get('/clan', { preHandler: guard }, async (req) => myClan(db, settings, req.user!.id, now()));

  app.post('/clans', { preHandler: guard }, async (req, reply) => {
    const parsed = clanCreateSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const res = await handle(reply, () =>
      createClan(db, settings, req.user!.id, parsed.data, now()),
    );
    return reply.statusCode === 200 ? reply.code(201).send(res) : res;
  });

  app.get('/clans', { preHandler: guard }, async (req, reply) => {
    const parsed = z.object({ q: z.string().max(40).default('') }).safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    return listClans(db, settings, parsed.data.q);
  });

  app.get('/clans/ranking', { preHandler: guard }, async (req, reply) => {
    const parsed = z
      .object({
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const month = parsed.data.month ?? parisDayKey(now()).slice(0, 7);
    const ranking = await clanRanking(db, settings, month);
    return { month, clans: ranking.map(({ id: _id, ...r }) => r) };
  });

  app.get('/clans/:tag', { preHandler: guard }, async (req, reply) => {
    const p = tagParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return handle(reply, () => publicClan(db, settings, req.user!.id, p.data.tag, now()));
  });

  app.post('/clans/:tag/join', { preHandler: guard }, async (req, reply) => {
    const p = tagParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return handle(reply, () => joinClan(db, settings, req.user!.id, p.data.tag, now()));
  });

  app.delete('/clans/:tag/request', { preHandler: guard }, async (req, reply) => {
    const p = tagParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return handle(reply, () => cancelRequest(db, req.user!.id, p.data.tag));
  });

  app.patch('/clan', { preHandler: guard }, async (req, reply) => {
    const parsed = clanIdentitySchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    return handle(reply, () => updateClan(db, req.user!.id, parsed.data));
  });

  app.post('/clan/leave', { preHandler: guard }, async (req, reply) =>
    handle(reply, () => leaveClan(db, settings, req.user!.id, now())),
  );

  app.post('/clan/invite/:username', { preHandler: guard }, async (req, reply) => {
    const p = userParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return handle(reply, () => inviteToClan(db, settings, req.user!.id, p.data.username, now()));
  });

  app.post('/clan/requests/:username', { preHandler: guard }, async (req, reply) => {
    const p = userParams.safeParse(req.params);
    const body = z.object({ accept: z.boolean() }).strict().safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    return handle(reply, () =>
      decideRequest(db, settings, req.user!.id, p.data.username, body.data.accept, now()),
    );
  });

  app.delete('/clan/members/:username', { preHandler: guard }, async (req, reply) => {
    const p = userParams.safeParse(req.params);
    if (!p.success) return sendInvalid(reply, p.error);
    return handle(reply, () => kickMember(db, settings, req.user!.id, p.data.username, now()));
  });

  app.put('/clan/members/:username/role', { preHandler: guard }, async (req, reply) => {
    const p = userParams.safeParse(req.params);
    const body = z
      .object({ role: z.enum(CLAN_ROLES) })
      .strict()
      .safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!body.success) return sendInvalid(reply, body.error);
    return handle(reply, () =>
      setRole(db, settings, req.user!.id, p.data.username, body.data.role),
    );
  });

  app.post('/clan/chest', { preHandler: guard }, async (req, reply) =>
    handle(reply, () => openChest(db, settings, req.user!.id, now(), randomInt)),
  );
};

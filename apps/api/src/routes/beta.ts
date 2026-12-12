import { randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  feedback,
  feedbackAttachments,
  inviteCodes,
  moderationLog,
  packTypes,
  users,
  type Db,
} from '@pixpedia/db';
import {
  CLASSIC_PACK_ODDS,
  RARITY_KEYS,
  deleteAccountSchema,
  feedbackSchema,
  inviteCreateSchema,
  packOddsSchema,
  perCardChance,
  type SlotOdds,
} from '@pixpedia/shared';
import { requireAdmin, requireUser } from '../auth/plugin';
import { verifyPassword } from '../auth/password';
import { SESSION_COOKIE } from '../auth/sessions';
import { sendInvalid } from '../errors';
import { cookieDomain } from '../auth/cookie-domain';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Seuil de signalement des soldes d'éclats (spec §26.6). */
const RICH_ACCOUNT_SHARDS = 6000;

/** Code lisible, sans caractères ambigus (0/O, 1/I) : « PIX-7KQ4-M2ZD ». */
export function newInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `PIX-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/**
 * Bêta fermée (phase 7) : retours des testeurs, suppression de compte (RGPD), invitations et
 * tableau de bord d'équilibrage (taux de drop modifiables) dans le back-office.
 */
export const betaRoutes: FastifyPluginAsync<{
  db: Db;
  cookiePath: string;
  now?: () => Date;
}> = async (app, { db, cookiePath, now = () => new Date() }) => {
  /** « Donner mon avis » : bug, idée, équilibrage, avec la page en cours. */
  app.post(
    '/feedback',
    { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = feedbackSchema.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      await db.insert(feedback).values({
        userId: req.user!.id,
        kind: body.data.kind,
        message: body.data.message,
        page: body.data.page ?? null,
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) || null,
      });
      return reply.code(201).send({ sent: true });
    },
  );

  /**
   * Suppression du compte (RGPD, spec §21.1) : mot de passe demandé, puis effacement du compte
   * et de tout ce qui lui est lié (classeur, ouvertures, éclats, sessions, signalements, avis).
   */
  app.delete(
    '/me',
    { preHandler: requireUser, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const body = deleteAccountSchema.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      const [user] = await db.select().from(users).where(eq(users.id, req.user!.id));
      if (!user || !(await verifyPassword(user.passwordHash, body.data.password))) {
        return reply.code(403).send({ error: 'wrong_password' });
      }
      await db.delete(users).where(eq(users.id, user.id));
      reply.clearCookie(SESSION_COOKIE, { path: cookiePath, domain: cookieDomain() });
      return reply.code(204).send();
    },
  );

  /** Retours du jeu et du forum #bugs (D6), les ouverts d'abord. */
  app.get('/admin/feedback', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        id: feedback.id,
        kind: feedback.kind,
        message: feedback.message,
        page: feedback.page,
        status: feedback.status,
        createdAt: feedback.createdAt,
        username: users.username,
        source: feedback.source,
        title: feedback.title,
        tags: feedback.tags,
        discordUsername: feedback.discordUsername,
        discordThreadId: feedback.discordThreadId,
        discordChannel: feedback.discordChannel,
        mergedInto: feedback.mergedInto,
        /** Conversation Discord (31/10) : réponses du fil, dans l'ordre. */
        messages: sql<
          { username: string; body: string; attachments: string[]; at: string }[]
        >`coalesce((select json_agg(json_build_object('username', m.discord_username, 'body', m.body,
            'attachments', m.attachments, 'at', m.created_at) order by m.created_at, m.id)
          from feedback_messages m where m.feedback_id = ${feedback.id}), '[]')`,
        attachments: sql<
          number[]
        >`coalesce((select array_agg(a.id order by a.id) from feedback_attachments a where a.feedback_id = ${feedback.id}), '{}')`,
      })
      .from(feedback)
      .leftJoin(users, eq(users.id, feedback.userId))
      .orderBy(
        sql`${feedback.status} in ('done', 'rejected', 'duplicate')`,
        desc(feedback.createdAt),
      )
      .limit(300);
    return { feedback: rows };
  });

  /** Capture d'un retour (dashboard seulement). */
  app.get(
    '/admin/feedback/:id/attachments/:aid',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const p = z
        .object({ id: z.coerce.number().int().positive(), aid: z.coerce.number().int().positive() })
        .safeParse(req.params);
      if (!p.success) return sendInvalid(reply, p.error);
      const [a] = await db
        .select()
        .from(feedbackAttachments)
        .where(
          and(
            eq(feedbackAttachments.id, p.data.aid),
            eq(feedbackAttachments.feedbackId, p.data.id),
          ),
        );
      if (!a) return reply.code(404).send({ error: 'not_found' });
      return reply
        .type(a.mime)
        .header('cache-control', 'private, max-age=3600')
        .header('content-security-policy', "default-src 'none'")
        .send(a.data);
    },
  );

  app.post('/admin/feedback/:id/done', { preHandler: requireAdmin }, async (req, reply) => {
    const params = idParams.safeParse(req.params);
    if (!params.success) return sendInvalid(reply, params.error);
    await db.update(feedback).set({ status: 'done' }).where(eq(feedback.id, params.data.id));
    return { done: true };
  });

  app.get('/admin/invites', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        code: inviteCodes.code,
        maxUses: inviteCodes.maxUses,
        uses: inviteCodes.uses,
        expiresAt: inviteCodes.expiresAt,
        note: inviteCodes.note,
        createdAt: inviteCodes.createdAt,
      })
      .from(inviteCodes)
      .orderBy(desc(inviteCodes.createdAt))
      .limit(200);
    return { invites: rows };
  });

  app.post('/admin/invites', { preHandler: requireAdmin }, async (req, reply) => {
    const body = inviteCreateSchema.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const { maxUses, days, note } = body.data;
    const [invite] = await db
      .insert(inviteCodes)
      .values({
        code: newInviteCode(),
        maxUses,
        expiresAt: days ? new Date(Date.now() + days * 24 * 3600 * 1000) : null,
        note: note || null,
        createdBy: req.user!.id,
      })
      .returning();
    return reply.code(201).send(invite);
  });

  /**
   * Tableau de bord d'équilibrage : joueurs actifs, packs ouverts par jour, raretés tirées
   * comparées aux taux publiés, éclats en circulation, packs de boutique les plus ouverts.
   */
  app.get('/admin/stats', { preHandler: requireAdmin }, async () => {
    const [players] = (
      await db.execute<{ total: number; active7: number; active1: number }>(sql`
        select (select count(*) from users)::int as total,
               (select count(distinct user_id) from pack_openings
                 where opened_at > ${now().toISOString()}::timestamptz - interval '7 days')::int as active7,
               (select count(distinct user_id) from pack_openings
                 where opened_at > ${now().toISOString()}::timestamptz - interval '1 day')::int as active1
      `)
    ).rows;
    const { rows: perDay } = await db.execute<{ day: string; packs: number }>(sql`
      select to_char(d, 'YYYY-MM-DD') as day, count(o.id)::int as packs
      from generate_series(current_date - 13, current_date, interval '1 day') d
      left join pack_openings o on o.opened_at >= d and o.opened_at < d + interval '1 day'
      group by d order by d
    `);
    const { rows: rarities } = await db.execute<{ rarity: string; n: number }>(sql`
      select c->>'rarity' as rarity, count(*)::int as n
      from pack_openings o
      join pack_types p on p.id = o.pack_type_id and p.code = 'standard'
      cross join jsonb_array_elements(o.cards) c
      where o.opened_at > ${now().toISOString()}::timestamptz - interval '30 days'
      group by 1
    `);
    const [standard] = await db
      .select({ odds: packTypes.odds })
      .from(packTypes)
      .where(eq(packTypes.code, 'standard'));
    const odds = (standard?.odds as SlotOdds[] | undefined) ?? CLASSIC_PACK_ODDS;
    const drawn = rarities.reduce((a, r) => a + r.n, 0);
    const [economy] = (
      await db.execute<{ shards: number; bound: number; recycled30: number; spent30: number }>(sql`
        select coalesce(sum(shards), 0)::int as shards, coalesce(sum(bound_shards), 0)::int as bound,
               (select coalesce(sum(delta), 0) from currency_ledger
                 where reason = 'recycle' and created_at > ${now().toISOString()}::timestamptz - interval '30 days')::int as recycled30,
               (select coalesce(-sum(delta), 0) from currency_ledger
                 where delta < 0 and created_at > ${now().toISOString()}::timestamptz - interval '30 days')::int as spent30
        from users
      `)
    ).rows;
    const { rows: topShop } = await db.execute<{ name: string; n: number }>(sql`
      select p.name, count(*)::int as n
      from pack_openings o join pack_types p on p.id = o.pack_type_id
      where p.filter ? 'set' and o.opened_at > ${now().toISOString()}::timestamptz - interval '30 days'
      group by p.name order by n desc limit 10
    `);
    // Soldes conservés au passage au nouveau barème (§26.6) : au-dessus de 6 000 éclats, un
    // compte de test ou un abus, à regarder.
    const { rows: richAccounts } = await db.execute<{
      username: string;
      shards: number;
      bound_shards: number;
    }>(sql`
      select username, shards, bound_shards from users
      where shards > ${RICH_ACCOUNT_SHARDS} order by shards desc limit 50
    `);
    return {
      richAccounts: richAccounts.map((r) => ({
        username: r.username,
        shards: r.shards,
        boundShards: r.bound_shards,
      })),
      richThreshold: RICH_ACCOUNT_SHARDS,
      players: players!,
      packsPerDay: perDay,
      rarities: RARITY_KEYS.map((r) => ({
        rarity: r,
        drawn: rarities.find((x) => x.rarity === r)?.n ?? 0,
        observed: drawn ? (rarities.find((x) => x.rarity === r)?.n ?? 0) / drawn : 0,
        expected: perCardChance(r, odds),
      })),
      cardsDrawn30: drawn,
      economy: economy!,
      topShop,
      odds,
    };
  });

  /**
   * Taux du pack standard (et de la boutique, qui suit les mêmes taux), modifiables pendant la
   * bêta : chaque emplacement doit faire 100 %, publiés aussitôt, modification journalisée.
   */
  app.put('/admin/odds', { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = packOddsSchema.safeParse(req.body);
    if (!parsed.success) return sendInvalid(reply, parsed.error);
    const odds = parsed.data;
    await db.transaction(async (tx) => {
      const [before] = await tx
        .select({ odds: packTypes.odds })
        .from(packTypes)
        .where(eq(packTypes.code, 'standard'));
      await tx
        .update(packTypes)
        .set({ odds })
        .where(sql`${packTypes.code} = 'standard' or ${packTypes.filter} ? 'set'`);
      await tx.insert(moderationLog).values({
        adminId: req.user!.id,
        action: 'odds',
        details: { before: before?.odds ?? null, after: odds },
      });
    });
    return { odds };
  });
};

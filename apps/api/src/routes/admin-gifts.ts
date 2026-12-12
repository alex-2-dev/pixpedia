import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ADMIN_GIFT_FINISHES,
  ADMIN_GIFT_MAX_CARDS,
  ADMIN_GIFT_MAX_COUNT,
  AdminGiftError,
  adminGiftCards,
  giftHistory,
  type Db,
} from '@pixpedia/db';
import { requireAdmin } from '../auth/plugin';
import { sendInvalid } from '../errors';

const giftBody = z.object({
  /** `all` ou une liste de pseudos. */
  to: z.union([z.literal('all'), z.array(z.string().trim().min(1).max(40)).min(1).max(200)]),
  cards: z
    .array(
      z.object({
        cardId: z.number().int().positive(),
        finish: z.enum(ADMIN_GIFT_FINISHES).default('normal'),
        count: z.number().int().min(1).max(ADMIN_GIFT_MAX_COUNT).default(1),
      }),
    )
    .min(1)
    .max(ADMIN_GIFT_MAX_CARDS),
  bound: z.boolean().default(true),
  reason: z.string().trim().min(3).max(200),
  /** Aperçu sans rien donner (le dashboard l'appelle avant de confirmer). */
  dryRun: z.boolean().default(true),
  /** Clé d'un envoi interrompu à relancer. */
  batch: z.string().trim().max(80).optional(),
});

const historyQuery = z.object({
  source: z.enum(['player', 'team']).optional(),
  player: z.string().trim().max(40).optional(),
  cardId: z.coerce.number().int().positive().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

/**
 * Dons de cartes (dashboard, 12/12) : historique de tous les dons (joueurs et équipe), avec
 * filtres ; don de l'équipe à un joueur, une liste ou tous (admins, code de double
 * authentification redemandé, motif obligatoire, journal). Service `adminGiftCards`.
 */
export const adminGiftRoutes: FastifyPluginAsync<{ db: Db; now: () => Date }> = async (
  app,
  { db, now },
) => {
  const guard = { preHandler: requireAdmin };

  app.get('/admin/gifts', guard, async (req, reply) => {
    const q = historyQuery.safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const { page, ...f } = q.data;
    const per = 50;
    const r = await giftHistory(db, { ...f, limit: per, offset: (page - 1) * per });
    return { ...r, page, perPage: per };
  });

  /** Recherche de cartes par nom pour le formulaire (20 au plus). */
  app.get('/admin/gifts/cards', guard, async (req, reply) => {
    const q = z.object({ q: z.string().trim().min(2).max(80) }).safeParse(req.query);
    if (!q.success) return sendInvalid(reply, q.error);
    const like = `%${q.data.q.toLowerCase().replace(/[%_\\]/g, '\\$&')}%`;
    const asId = /^\d+$/.test(q.data.q) ? Number(q.data.q) : 0;
    const { rows } = await db.execute<{
      id: number;
      name: string;
      rarity: string;
      year: number | null;
    }>(sql`
      select c.id, g.name, c.rarity, extract(year from g.first_release_date)::int as year
      from cards c join games g on g.id = c.game_id
      where g.status <> 'excluded' and (c.id = ${asId} or lower(g.name) like ${like})
      order by (c.id = ${asId}) desc, length(g.name), g.name limit 20
    `);
    return { cards: rows.map((r) => ({ ...r, id: Number(r.id) })) };
  });

  app.post('/admin/gifts', guard, async (req, reply) => {
    const b = giftBody.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      return await adminGiftCards(db, {
        adminId: req.staff!.id,
        to: b.data.to,
        cards: b.data.cards,
        bound: b.data.bound,
        reason: b.data.reason,
        dryRun: b.data.dryRun,
        now: now(),
        batch: b.data.batch,
      });
    } catch (err) {
      if (err instanceof AdminGiftError) {
        return reply.code(409).send({ error: err.code, message: err.message });
      }
      throw err;
    }
  });
};

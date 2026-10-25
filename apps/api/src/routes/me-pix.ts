import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@pixpedia/db';
import { PIX_SOURCE_RE, pixChoiceSchema, pixGridSchema } from '@pixpedia/shared';
import { requireAdmin, requireUser } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import { myPix, savePix } from '../services/pix';

/** « Mon Pix » (joueur) et page Pix du dashboard (section `pix`, droits Configuration). */
export const pixMeRoutes: FastifyPluginAsync<{ db: Db; now: () => Date }> = async (
  app,
  { db, now },
) => {
  app.get('/me/pix', { preHandler: requireUser }, async (req) => myPix(db, req.user!.id, now()));

  app.put('/me/pix', { preHandler: requireUser }, async (req, reply) => {
    const b = pixChoiceSchema.safeParse(req.body);
    if (!b.success) return sendInvalid(reply, b.error);
    try {
      return await savePix(db, req.user!.id, b.data, now());
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  const guard = { preHandler: requireAdmin };
  app.get('/admin/pix/items', guard, async () => {
    const { rows } = await db.execute(sql`
      select i.code, i.slot, i.name, i.grid, i.effect, i.source, i.season_id, i.active,
        (select count(*)::int from user_pix_items u where u.item_id = i.id) as owners
      from pix_items i order by i.slot, i.code
    `);
    return { items: rows };
  });

  const itemBody = z
    .object({
      slot: z.enum(['head', 'face', 'body', 'hand', 'aura', 'mood']),
      name: z.string().trim().min(1).max(60),
      grid: z.union([pixGridSchema, z.array(z.string()).length(0)]),
      effect: z.enum(['holo', 'flame', 'cartridge']).nullable(),
      source: z.string().regex(PIX_SOURCE_RE),
      active: z.boolean(),
    })
    .strict()
    .refine((b) => b.slot === 'mood' || b.grid.length === 16, 'grille 12×16 obligatoire');
  app.put('/admin/pix/items/:code', guard, async (req, reply) => {
    const p = z.object({ code: z.string().regex(/^[a-z0-9_]{2,40}$/) }).safeParse(req.params);
    const b = itemBody.safeParse(req.body);
    if (!p.success) return sendInvalid(reply, p.error);
    if (!b.success) return sendInvalid(reply, b.error);
    const i = b.data;
    await db.execute(sql`
      insert into pix_items (code, slot, name, grid, effect, source, active)
      values (${p.data.code}, ${i.slot}, ${i.name}, ${sql.param(i.grid)}::text[], ${i.effect}, ${i.source}, ${i.active})
      on conflict (code) do update set slot = excluded.slot, name = excluded.name,
        grid = excluded.grid, effect = excluded.effect, source = excluded.source, active = excluded.active
    `);
    return { ok: true };
  });
};

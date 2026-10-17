import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Db, Settings } from '@pixpedia/db';
import { requireUser } from '../auth/plugin';
import { requireFlag } from './settings';

interface Client {
  userId: number;
  blocked: Set<number>;
  send: (data: string) => void;
}

/**
 * Bandeau Hall of Fame en direct (lot 6, `FEATURE_TRADES`) : flux SSE `/drops/stream`. Un seul
 * lecteur des nouveaux `drop_events` (toutes les `pollMs`, seulement s'il y a des abonnés) les
 * pousse à chaque joueur connecté, sauf ses propres tirages, ceux des joueurs qui masquent leur
 * activité et ceux des joueurs bloqués dans un sens ou l'autre.
 */
export const dropsStreamRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  pollMs?: number;
}> = async (app, { db, settings, pollMs = 3000 }) => {
  const clients = new Set<Client>();
  let lastId: number | null = null;
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const poll = async () => {
    if (running) return;
    running = true;
    try {
      if (lastId === null) {
        const { rows } = await db.execute<{ id: number }>(
          sql`select coalesce(max(id), 0) as id from drop_events`,
        );
        lastId = Number(rows[0]!.id);
        return;
      }
      const { rows } = await db.execute<{
        id: number;
        user_id: number;
        username: string;
        card_id: number;
        name: string;
        created_at: Date;
      }>(sql`
        select e.id, e.user_id, u.username, e.card_id, g.name, e.created_at
        from drop_events e join users u on u.id = e.user_id
        join cards c on c.id = e.card_id join games g on g.id = c.game_id
        left join user_profiles p on p.user_id = e.user_id
        where e.kind = 'card_drop_hof' and e.id > ${lastId}
          and not coalesce(p.hide_activity, false)
        order by e.id limit 20
      `);
      for (const r of rows) {
        lastId = Math.max(lastId, Number(r.id));
        const data = JSON.stringify({
          id: Number(r.id),
          username: r.username,
          cardId: r.card_id,
          name: r.name,
          createdAt: new Date(r.created_at).toISOString(),
        });
        for (const c of clients) {
          if (c.userId !== r.user_id && !c.blocked.has(r.user_id)) c.send(data);
        }
      }
    } catch (err) {
      app.log.error(err, 'flux des drops');
    } finally {
      running = false;
    }
  };

  const start = () => {
    if (timer) return;
    void poll();
    timer = setInterval(() => void poll(), pollMs);
  };
  const stop = () => {
    if (timer && !clients.size) {
      clearInterval(timer);
      timer = null;
      lastId = null;
    }
  };
  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
  });

  app.get(
    '/drops/stream',
    { preHandler: [requireUser, requireFlag(settings, 'FEATURE_TRADES')] },
    async (req, reply) => {
      const userId = req.user!.id;
      const { rows } = await db.execute<{ id: number }>(sql`
        select case when blocker = ${userId} then blocked else blocker end as id
        from user_blocks where blocker = ${userId} or blocked = ${userId}
      `);
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Nginx : pas de mise en tampon du flux.
        'x-accel-buffering': 'no',
      });
      res.write('retry: 10000\n\n');
      const client: Client = {
        userId,
        blocked: new Set(rows.map((r) => r.id)),
        send: (data) => res.write(`event: hof\ndata: ${data}\n\n`),
      };
      clients.add(client);
      start();
      // Battement toutes les 25 s : les proxys ne coupent pas un flux silencieux.
      const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.raw.on('close', () => {
        clearInterval(beat);
        clients.delete(client);
        stop();
      });
    },
  );
};

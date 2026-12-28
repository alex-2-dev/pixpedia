import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '@pixpedia/db';
import type { DiscordStatus } from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import type { BotControlConfig } from '../services/bot-control';
import { createGuildMembership } from '../services/discord-membership';
import { discordOf } from '../services/linked-accounts';

/** Message Discord de l'accueil : compte associé, et présence sur le serveur si on peut savoir. */
export const discordStatusRoutes: FastifyPluginAsync<{
  db: Db;
  bot: BotControlConfig;
  now: () => Date;
}> = async (app, { db, bot, now }) => {
  const inGuild = createGuildMembership(bot, now);
  app.get(
    '/me/discord-status',
    { preHandler: requireUser },
    async (req): Promise<DiscordStatus> => {
      const link = await discordOf(db, req.user!.id);
      return { linked: !!link, inGuild: link ? await inGuild(link.discordId) : null };
    },
  );
};

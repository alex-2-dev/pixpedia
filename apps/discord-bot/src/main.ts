import { createGameApi } from './api';
import { PixpediaBot, recordError, toMessage } from './bot';
import { DropFeedLimiter, parseDropFeed } from './events';
import { createHttpServer } from './http';
import { loadLayout } from './layout';

/**
 * Bot Discord Pixpedia (partie C). Variables (`.env.prod`) :
 * DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_BOT_ADMIN_IDS (liste séparée par des virgules),
 * PIXPEDIA_API_URL (http://api:3014), DISCORD_BOT_TOKEN_INTERNAL, DISCORD_BOT_WEBHOOK_SECRET,
 * PUBLIC_URL, BOT_PORT (3200), DROP_FEED_PER_MINUTE (6), DROP_FEED (hof,final,fullart,set).
 */
const env = process.env;
const need = (k: string) => {
  const v = env[k];
  if (!v) throw new Error(`${k} manquant`);
  return v;
};

const api = createGameApi(
  env.PIXPEDIA_API_URL ?? 'http://api:3014',
  need('DISCORD_BOT_TOKEN_INTERNAL'),
  fetch,
  need('DISCORD_BOT_WEBHOOK_SECRET'),
);
const bot = new PixpediaBot(
  {
    token: need('DISCORD_BOT_TOKEN'),
    guildId: need('DISCORD_GUILD_ID'),
    publicUrl: env.PUBLIC_URL ?? 'https://beta.pixpedia.fr',
    adminIds: (env.DISCORD_BOT_ADMIN_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },
  api,
  loadLayout(),
);

await bot.start();
console.log(`[bot] connecté à ${bot.requireGuild().name}`);

const server = createHttpServer(
  {
    webhookSecret: need('DISCORD_BOT_WEBHOOK_SECRET'),
    controlToken: env.BOT_CONTROL_TOKEN || need('DISCORD_BOT_TOKEN_INTERNAL'),
  },
  {
    api,
    publicUrl: bot.cfg.publicUrl,
    post: async (channel, reply) => {
      const ch = bot.channel(channel);
      if (!ch) throw new Error(`#${channel} introuvable`);
      await ch.send({
        ...toMessage(reply),
        allowedMentions: {
          users: [...(reply.content ?? '').matchAll(/<@(\d+)>/g)].map((m) => m[1]!),
        },
      });
    },
    syncRoles: (id) => bot.syncRoles(id),
    announce: (a) => bot.announce(a),
    feedbackStatus: (threadId, tags, message, channel) =>
      bot.feedbackStatus(threadId, tags, message, channel),
    dropKinds: parseDropFeed(env.DROP_FEED),
    dm: (id, content, link) => bot.dm(id, content, link),
    log: (text) => bot.log(text),
  },
  {
    latencyMs: () => bot.latencyMs,
    guildName: () => bot.requireGuild().name,
    setup: (mode, prune) => bot.setup(mode, prune),
    isMember: (id) => bot.isMember(id),
    syncRoles: (id) => bot.syncRoles(id),
    syncAllRoles: () => bot.syncAllRoles(),
    feedbackBackfill: () => bot.feedbackBackfill(),
  },
  new DropFeedLimiter(Number(env.DROP_FEED_PER_MINUTE ?? 6)),
);
server.listen(Number(env.BOT_PORT ?? 3200), () =>
  console.log(`[bot] webhooks et contrôle sur ${env.BOT_PORT ?? 3200}`),
);

/** Heure de Paris (« 23:00 ») et jour, pour les tâches planifiées du bot. */
const paris = () => {
  const p = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return {
    hm: `${get('hour')}:${get('minute')}`,
    day: `${get('year')}-${get('month')}-${get('day')}`,
  };
};
const done = new Set<string>();
setInterval(() => {
  const { hm, day } = paris();
  // 23 h : rappel des packs de saison du jour, en message privé, pour qui l'a activé.
  if (hm === '23:00' && !done.has(`dm:${day}`)) {
    done.add(`dm:${day}`);
    void api
      .reminders()
      .then(async ({ reminders }) => {
        let n = 0;
        for (const r of reminders) {
          const ok = await bot.dm(
            r.discordId,
            `⏰ ${r.username} : il te reste ${r.available} pack(s) de saison aujourd’hui. Ils disparaissent à minuit !`,
            { label: 'Ouvrir mes packs', path: '/saison' },
          );
          if (ok) n++;
          await new Promise((res) => setTimeout(res, 500));
        }
        await bot.log(`⏰ rappels de 23 h envoyés : ${n}`);
      })
      .catch((e) => recordError(`rappels : ${(e as Error).message}`));
  }
  // 18 h : stock de packs classiques plein (01/11), même option que le rappel de 23 h.
  if (hm === '18:00' && !done.has(`stock:${day}`)) {
    done.add(`stock:${day}`);
    void api
      .stockReminders()
      .then(async ({ reminders }) => {
        let n = 0;
        for (const r of reminders) {
          const ok = await bot.dm(
            r.discordId,
            `📦 ${r.username} : ton stock de packs est plein (${r.available}/${r.max}). Les prochains packs sont perdus tant que tu ne l’ouvres pas !`,
            { label: 'Ouvrir mes packs', path: '/' },
          );
          if (ok) n++;
          await new Promise((res) => setTimeout(res, 500));
        }
        await bot.log(`📦 rappels « stock plein » de 18 h envoyés : ${n}`);
      })
      .catch((e) => recordError(`rappels stock : ${(e as Error).message}`));
  }
  // 4 h 30 : recalcul complet des rôles.
  if (hm === '04:30' && !done.has(`roles:${day}`)) {
    done.add(`roles:${day}`);
    void bot.syncAllRoles().catch((e) => recordError(`rôles : ${(e as Error).message}`));
  }
}, 30_000);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    server.close();
    void bot.client.destroy().finally(() => process.exit(0));
  });
}

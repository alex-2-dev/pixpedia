import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  DiscordAPIError,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  Partials,
  RESTJSONErrorCodes,
  type AnyThreadChannel,
  type Guild,
  type GuildMember,
  type Interaction,
  type Message,
  type TextChannel,
} from 'discord.js';
import { GameApiError, type GameApi } from './api';
import {
  PASSWORD_NOTICE,
  STAFF_COMMANDS,
  autocomplete,
  commandDefinitions,
  errorReply,
  handleButton,
  handlers,
  type BotReply,
  type CommandInput,
} from './commands';
import {
  conversationRoot,
  feedbackReceipt,
  feedbackSubmission,
  isMemberMessage,
  keptAttachments,
} from './feedback';
import {
  FEEDBACK_CHANNEL_NAMES,
  FEEDBACK_CHANNELS,
  feedbackTitleFromMessage,
  isFeedbackChannel,
} from '@pixpedia/shared';
import { managedRoleNames, roleName, rulesPasteText, withRules, type Layout } from './layout';
import { announcementMessage, type AnnouncePayload } from './announce';
import { applySetup, previewSetup } from './setup-apply';

export interface BotConfig {
  token: string;
  guildId: string;
  publicUrl: string;
  /** IDs Discord autorisés pour les commandes staff (en plus de la permission Administrateur). */
  adminIds: string[];
}

/** État du bot pour /bot-etat et le dashboard (`/control/health`). */
export const health = {
  startedAt: Date.now(),
  lastErrors: [] as { at: string; message: string }[],
  recentCommands: [] as { at: string; command: string; user: string }[],
  webhooks: { received: 0, rejected: 0 },
};
export function recordError(message: string) {
  health.lastErrors.unshift({ at: new Date().toISOString(), message: message.slice(0, 300) });
  health.lastErrors.length = Math.min(health.lastErrors.length, 20);
}

/** Limite par utilisateur : 6 commandes par 20 secondes. */
const usage = new Map<string, number[]>();
export function rateLimited(userId: string, now = Date.now()) {
  const recent = (usage.get(userId) ?? []).filter((t) => now - t < 20_000);
  recent.push(now);
  usage.set(userId, recent);
  return recent.length > 6;
}

export function toMessage(reply: BotReply) {
  const embeds = reply.embed
    ? [
        new EmbedBuilder()
          .setTitle(reply.embed.title)
          .setColor(reply.embed.color ?? 0x4fe3d1)
          .setDescription(reply.embed.description ?? null)
          .addFields(reply.embed.fields ?? [])
          .setImage(reply.embed.image ?? null)
          .setFooter(reply.embed.footer ? { text: reply.embed.footer } : null),
      ]
    : [];
  const buttons = (reply.buttons ?? []).slice(0, 5).map((b) =>
    'url' in b
      ? new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(b.label).setURL(b.url)
      : new ButtonBuilder()
          .setStyle(b.danger ? ButtonStyle.Secondary : ButtonStyle.Primary)
          .setLabel(b.label)
          .setCustomId(b.customId),
  );
  return {
    content: reply.content,
    embeds,
    files: reply.file ? [new AttachmentBuilder(reply.file.data, { name: reply.file.name })] : [],
    components: buttons.length
      ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)]
      : [],
  };
}

const memberMessage = (m: Message) =>
  isMemberMessage({ type: m.type, content: m.content, attachmentCount: m.attachments.size });

export class PixpediaBot {
  readonly client: Client;
  private guild: Guild | null = null;

  constructor(
    readonly cfg: BotConfig,
    readonly api: GameApi,
    readonly layout: Layout,
  ) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.GuildMessages,
        // Texte et captures des posts du forum #bugs (retours D6) : intention privilégiée, à cocher
        // dans le portail Discord (Bot → Message Content Intent) avant `DISCORD_MESSAGE_CONTENT=1`,
        // sinon Discord refuse la connexion. Sans elle : titre et tags seulement.
        ...(process.env.DISCORD_MESSAGE_CONTENT === '1' ? [GatewayIntentBits.MessageContent] : []),
      ],
      partials: [Partials.Message, Partials.Reaction, Partials.User, Partials.Channel],
    });
    this.client.on(Events.InteractionCreate, (i) => void this.onInteraction(i));
    this.client.on(Events.GuildMemberAdd, (m) => void this.welcome(m));
    this.client.on(
      Events.MessageReactionAdd,
      (r, u) => void this.onReaction(r.message.id, r.emoji.name, u.id, true),
    );
    this.client.on(
      Events.MessageReactionRemove,
      (r, u) => void this.onReaction(r.message.id, r.emoji.name, u.id, false),
    );
    this.client.on(Events.ThreadCreate, (thread, newly) => {
      if (newly) void this.onForumPost(thread);
    });
    this.client.on(Events.MessageCreate, (m) => void this.onFeedbackMessage(m));
    this.client.on(Events.Error, (e) => recordError(e.message));
  }

  get ctx() {
    return { api: this.api, publicUrl: this.cfg.publicUrl };
  }

  async start() {
    await this.client.login(this.cfg.token);
    await new Promise<void>((r) => this.client.once(Events.ClientReady, () => r()));
    this.guild = await this.client.guilds.fetch(this.cfg.guildId);
    // Commandes du serveur : mises à jour à chaque démarrage (immédiates, contrairement aux globales).
    await this.guild.commands.set(commandDefinitions());
  }

  get latencyMs() {
    return this.client.ws.ping >= 0 ? this.client.ws.ping : null;
  }

  requireGuild(): Guild {
    if (!this.guild) throw new Error('bot pas encore connecté');
    return this.guild;
  }

  channel(name: string): TextChannel | null {
    const ch = this.guild?.channels.cache.find(
      (c) => c.name === name && c.type !== ChannelType.GuildCategory,
    );
    return ch && ch.isTextBased() ? (ch as TextChannel) : null;
  }

  /** Images d'un message (5 Mo au plus, 4 au plus), téléchargées pour l'API. */
  private async messageFiles(m: Message) {
    const { kept, skipped } = keptAttachments(
      [...m.attachments.values()].map((a) => ({
        name: a.name,
        contentType: a.contentType,
        size: a.size,
        url: a.url,
      })),
    );
    const files = await Promise.all(
      kept.map(async (a) => ({
        name: a.name,
        mime: a.contentType!,
        data: Buffer.from(await (await fetch(a.url)).arrayBuffer()),
      })),
    );
    return { files, skipped };
  }

  /**
   * Nouveau post des forums #bugs et #suggestions (retours D6, 31/10) : envoyé à l'API (signé),
   * tag « nouveau » sur #bugs, et réponse dans le fil avec le numéro du retour.
   */
  private async onForumPost(thread: AnyThreadChannel, backfill = false) {
    const parent = thread.parent;
    if (!parent || parent.type !== ChannelType.GuildForum || !isFeedbackChannel(parent.name)) {
      return null;
    }
    try {
      const starter = await thread.fetchStarterMessage().catch(() => null);
      if (!starter || starter.author.bot) return null;
      const names = new Map(parent.availableTags.map((t) => [t.id, t.name]));
      const { files, skipped } = await this.messageFiles(starter);
      const input = feedbackSubmission({
        threadId: thread.id,
        title: thread.name,
        content: starter.content,
        tagNames: thread.appliedTags.map((id) => names.get(id) ?? '').filter(Boolean),
        authorId: starter.author.id,
        authorName: starter.author.username,
        files,
        channel: parent.name,
        backfill,
      });
      const res = await this.api
        .submitFeedback(input)
        .catch((err: unknown) => ({ error: err instanceof GameApiError ? err.code : 'error' }));
      // Historique (bouton du dashboard) : rien n'est réécrit dans un fil déjà transmis.
      if ('error' in res || !res.replayed) {
        if (!('error' in res) && parent.name === 'bugs') {
          await this.feedbackStatus(thread.id, [...input.tags, 'nouveau'], '');
        }
        if (!backfill || !('error' in res)) await thread.send(feedbackReceipt(res, skipped));
      }
      return res;
    } catch (err) {
      recordError((err as Error).message);
      return null;
    }
  }

  /**
   * Bouton « Récupérer l'historique Discord » du dashboard (31/10) : posts des forums #bugs et
   * #suggestions (ouverts et archivés), messages des salons bêta et de leurs fils, 500 par
   * salon au plus. Tout est rejouable : un retour ou une réponse déjà là n'est pas dupliqué.
   */
  async feedbackBackfill() {
    const guild = this.requireGuild();
    let feedback = 0;
    let messages = 0;
    const seen: string[] = [];
    const sendReply = async (root: string, m: Message) => {
      if (!memberMessage(m)) return;
      const ok = await this.api
        .submitFeedbackMessage({
          rootId: root,
          messageId: m.id,
          discordId: m.author.id,
          username: m.author.username,
          body: m.content.slice(0, 4000),
          attachments: [...m.attachments.values()].map((a) => a.name),
        })
        .then(
          () => true,
          () => false,
        );
      if (ok) messages++;
    };
    /** Messages d'un salon ou d'un fil, du plus ancien au plus récent (500 au plus). */
    const history = async (ch: { messages: TextChannel['messages'] }) => {
      const out: Message[] = [];
      let before: string | undefined;
      while (out.length < 500) {
        const page = await ch.messages.fetch({ limit: 100, before }).catch(() => null);
        if (!page?.size) break;
        out.push(...page.values());
        before = page.last()!.id;
        if (page.size < 100) break;
      }
      return out.reverse();
    };
    await guild.channels.fetch();
    const active = await guild.channels.fetchActiveThreads().catch(() => null);
    for (const name of FEEDBACK_CHANNEL_NAMES) {
      const ch = guild.channels.cache.find((c) => c.name === name);
      if (!ch) continue;
      seen.push(`#${name}`);
      const threads: AnyThreadChannel[] = [
        ...(active?.threads.filter((t) => t.parentId === ch.id).values() ?? []),
      ];
      if (ch.type === ChannelType.GuildForum || ch.type === ChannelType.GuildText) {
        const archived = await ch.threads.fetchArchived({ limit: 100 }).catch(() => null);
        threads.push(...(archived?.threads.values() ?? []));
      }
      if (ch.type === ChannelType.GuildForum) {
        for (const t of threads) {
          const res = await this.onForumPost(t, true);
          if (res && !('error' in res) && !res.replayed) feedback++;
          for (const m of await history(t as unknown as TextChannel)) {
            if (!m.author.bot && m.id !== t.id) await sendReply(t.id, m);
          }
        }
        continue;
      }
      if (ch.type !== ChannelType.GuildText) continue;
      for (const m of await history(ch)) {
        if (m.author.bot || !memberMessage(m)) continue;
        if (m.reference?.messageId) {
          await sendReply(m.reference.messageId, m);
          continue;
        }
        const { files } = await this.messageFiles(m);
        const res = await this.api
          .submitFeedback(
            feedbackSubmission({
              threadId: m.id,
              title: feedbackTitleFromMessage(m.content),
              content: m.content,
              tagNames: [],
              authorId: m.author.id,
              authorName: m.author.username,
              files,
              channel: name,
              backfill: true,
            }),
          )
          .catch(() => null);
        if (res && !res.replayed) {
          feedback++;
          await m.react('📥').catch(() => undefined);
        }
      }
      // Fils ouverts depuis un message du salon bêta.
      for (const t of threads) {
        for (const m of await history(t as unknown as TextChannel)) {
          if (!m.author.bot) await sendReply(t.id, m);
        }
      }
    }
    await this.log(
      `📥 Historique des retours : ${feedback} retour(s) et ${messages} réponse(s) récupérés (${seen.join(', ')}).`,
    );
    return { feedback, messages, channels: seen };
  }

  /**
   * Messages des retours (31/10) : un message d'un salon bêta (#bêta-retours, #bêta-bugs) crée
   * un retour ; une réponse dans un fil de #bugs / #suggestions, ou à un message d'un salon
   * bêta, rejoint la conversation du retour dans le dashboard.
   */
  private async onFeedbackMessage(m: Message) {
    if (m.author.bot || !m.inGuild() || !memberMessage(m)) return;
    const ch = m.channel;
    const thread = ch.isThread()
      ? {
          id: ch.id,
          parentName: ch.parent?.name ?? null,
          parentIsForum: ch.parent?.type === ChannelType.GuildForum,
        }
      : null;
    const channelName = ch.isThread() ? null : 'name' in ch ? ch.name : null;
    try {
      const root = conversationRoot({
        id: m.id,
        thread,
        channelName,
        replyTo: m.reference?.messageId ?? null,
      });
      if (root) {
        await this.api
          .submitFeedbackMessage({
            rootId: root,
            messageId: m.id,
            discordId: m.author.id,
            username: m.author.username,
            body: m.content.slice(0, 4000),
            attachments: [...m.attachments.values()].map((a) => a.name),
          })
          .catch(() => undefined); // fil d'avant la synchro : ignoré
        return;
      }
      // Nouveau message d'un salon bêta (pas une réponse) : un nouveau retour.
      if (!thread && isFeedbackChannel(channelName) && !FEEDBACK_CHANNELS[channelName].forum) {
        const { files, skipped } = await this.messageFiles(m);
        const res = await this.api
          .submitFeedback(
            feedbackSubmission({
              threadId: m.id,
              title: feedbackTitleFromMessage(m.content),
              content: m.content,
              tagNames: [],
              authorId: m.author.id,
              authorName: m.author.username,
              files,
              channel: channelName,
            }),
          )
          .catch((err: unknown) => ({ error: err instanceof GameApiError ? err.code : 'error' }));
        if ('error' in res) await m.reply(feedbackReceipt(res, skipped)).catch(() => undefined);
        else await m.react('📥').catch(() => undefined);
      }
    } catch (err) {
      recordError((err as Error).message);
    }
  }

  /** Statut changé dans le dashboard : tags du post (ceux connus du forum) et message. */
  async feedbackStatus(threadId: string, tags: string[], message: string, channel?: string) {
    const thread = await this.client.channels.fetch(threadId).catch(() => null);
    if (!thread || !thread.isThread()) {
      // Retour d'un salon bêta (31/10) : réponse au message de départ.
      const ch = channel ? this.channel(channel) : null;
      const msg = ch && message ? await ch.messages.fetch(threadId).catch(() => null) : null;
      if (msg) await msg.reply({ content: message, allowedMentions: { parse: [] } });
      return;
    }
    const parent = thread.parent;
    if (parent && parent.type === ChannelType.GuildForum) {
      const ids = tags
        .map((n) => parent.availableTags.find((t) => t.name === n)?.id)
        .filter((id): id is string => !!id)
        .slice(0, 5);
      await thread.setAppliedTags(ids).catch(() => undefined);
    }
    if (message) await thread.send(message);
  }

  async log(text: string) {
    await this.channel('logs-bot')
      ?.send({ content: text.slice(0, 1900), allowedMentions: { parse: [] } })
      .catch(() => undefined);
  }

  private isStaff(i: Interaction) {
    if (this.cfg.adminIds.length && !this.cfg.adminIds.includes(i.user.id)) return false;
    return i.inCachedGuild() && i.memberPermissions.has('Administrator');
  }

  private async onInteraction(i: Interaction) {
    try {
      if (i.isAutocomplete()) {
        const focused = i.options.getFocused();
        await i.respond(await autocomplete(this.ctx, i.user.id, i.commandName, String(focused)));
        return;
      }
      if (i.isButton()) {
        await i.deferReply({ ephemeral: true });
        await i.editReply(
          toMessage(await handleButton(this.ctx, i.user.id, i.customId).catch((e) => this.fail(e))),
        );
        return;
      }
      if (!i.isChatInputCommand()) return;
      health.recentCommands.unshift({
        at: new Date().toISOString(),
        command: i.commandName,
        user: i.user.tag,
      });
      health.recentCommands.length = Math.min(health.recentCommands.length, 30);
      void this.log(`/${i.commandName} par ${i.user.tag}`);
      if (rateLimited(i.user.id)) {
        await i.reply({ content: 'Doucement : réessaie dans quelques secondes.', ephemeral: true });
        return;
      }
      if (STAFF_COMMANDS.has(i.commandName)) {
        if (!this.isStaff(i)) {
          await i.reply({ content: 'Commande réservée au staff.', ephemeral: true });
          return;
        }
        await i.deferReply({ ephemeral: true });
        await i.editReply(
          toMessage(await this.staffCommand(i.commandName, i).catch((e) => this.fail(e))),
        );
        return;
      }
      const handler = handlers[i.commandName];
      if (!handler) return;
      const user = i.options.getUser('joueur');
      const input: CommandInput = {
        discordId: i.user.id,
        username: i.user.username,
        options: Object.fromEntries(
          i.options.data.map((o) => [o.name, o.value as string | number | boolean | undefined]),
        ),
        target: user ? { discordId: user.id, username: user.username } : undefined,
      };
      // Réponse différée : l'API et le rendu d'image peuvent prendre une seconde.
      const reply = await handler(this.ctx, input).catch((e) => this.fail(e));
      await i.reply({ ...toMessage(reply), ephemeral: reply.ephemeral });
    } catch (err) {
      recordError((err as Error).message);
    }
  }

  private fail(err: unknown): BotReply {
    const known = errorReply(this.ctx, err);
    if (known) return known;
    recordError((err as Error).message);
    void this.log(`⚠️ erreur : ${(err as Error).message}`);
    return { content: 'Une erreur est survenue. Elle a été notée.', ephemeral: true };
  }

  private async staffCommand(name: string, i: Interaction): Promise<BotReply> {
    if (!i.isChatInputCommand()) return { content: '', ephemeral: true };
    const guild = this.requireGuild();
    // /pix-staff (25/10) : une commande admin, quatre sous-commandes.
    if (name === 'pix-staff') {
      const sub = i.options.getSubcommand();
      if (sub === 'regles') {
        const apply = i.options.getBoolean('appliquer') ?? false;
        const rules = await this.currentRules();
        if (apply) await this.setup('apply', false);
        return {
          embed: {
            title: apply ? 'Règles appliquées sur le serveur' : 'Règles en vigueur',
            description:
              `${rules.fr.map((r, k) => `**${k + 1}.** ${r}`).join('\n')}\n\n**Écran « Règles » de Discord** (pas d’API officielle) : à coller à la main dans Paramètres du serveur → Règles :\n\`\`\`\n${rulesPasteText(rules)}\n\`\`\``.slice(
                0,
                4000,
              ),
          },
          ephemeral: true,
        };
      }
      if (sub === 'annonce-test') {
        const label = i.options.getString('bouton');
        await this.announce({
          title: i.options.getString('titre', true),
          body: i.options.getString('message', true),
          by: i.user.username,
          channel: 'staff-annonces-test',
          imageUrl: `${this.cfg.publicUrl.replace(/\/$/, '')}/brand/pixpedia-logo-fond-sombre.png`,
          button: label ? { label, url: i.options.getString('lien') ?? '/moi/comptes-lies' } : null,
          mention: true,
          test: true,
        });
        return {
          content:
            'Test envoyé dans #staff-annonces-test. Pour publier : dashboard → Discord et Twitch → Annonces (test de la même version obligatoire).',
          ephemeral: true,
        };
      }
      if (sub === 'etat') return this.staffCommand('bot-etat', i);
      name = 'setup-serveur';
    }
    if (name === 'setup-serveur') {
      const mode = i.options.getString('mode', true);
      const prune = i.options.getBoolean('prune') ?? false;
      const r = await this.setup(mode === 'apply' ? 'apply' : 'preview', prune);
      const changes = r.changes.filter((c) => c.action !== 'keep');
      return {
        embed: {
          title: mode === 'apply' ? 'Serveur mis à jour' : 'Aperçu (rien n’a changé)',
          description: `${r.summary}\n\n${changes
            .slice(0, 30)
            .map((c) => `• ${c.action} ${c.kind} **${c.name}**${c.detail ? ` (${c.detail})` : ''}`)
            .join('\n')}${changes.length > 30 ? `\n… et ${changes.length - 30} autres` : ''}`,
        },
        ephemeral: true,
      };
    }
    if (name === 'roles-sync') {
      const user = i.options.getUser('joueur');
      const n = user ? ((await this.syncRoles(user.id)) ? 1 : 0) : await this.syncAllRoles();
      return { content: `${n} membre(s) mis à jour.`, ephemeral: true };
    }
    if (name === 'bot-etat') {
      return {
        embed: {
          title: 'État du bot',
          fields: [
            { name: 'Latence', value: `${this.latencyMs ?? '—'} ms`, inline: true },
            {
              name: 'En ligne depuis',
              value: `<t:${Math.floor(health.startedAt / 1000)}:R>`,
              inline: true,
            },
            {
              name: 'Webhooks reçus',
              value: `${health.webhooks.received} (refusés : ${health.webhooks.rejected})`,
              inline: true,
            },
            {
              name: 'Dernières erreurs',
              value:
                health.lastErrors
                  .slice(0, 5)
                  .map((e) => `${e.at.slice(11, 19)} ${e.message}`)
                  .join('\n') || 'aucune',
            },
          ],
        },
        ephemeral: true,
      };
    }
    void guild;
    return { content: 'Commande inconnue.', ephemeral: true };
  }

  /** Règles en vigueur : dernière version du dashboard (API), sinon `server-layout.json`. */
  async currentRules() {
    const r = await this.ctx.api.rules().catch(() => null);
    return r ? { fr: r.fr, en: r.en } : this.layout.rules;
  }

  async setup(mode: 'preview' | 'apply', prune: boolean) {
    const guild = this.requireGuild();
    const botId = this.client.user!.id;
    const layout = withRules(this.layout, await this.currentRules());
    if (mode === 'preview') {
      const r = await previewSetup(guild, layout, botId, prune);
      // Écran « Règles » de Discord : pas d'API officielle, le texte est à coller à la main.
      return { ...r, rulesPasteText: rulesPasteText(layout.rules) };
    }
    const r = await applySetup(guild, layout, botId, { prune, publicUrl: this.cfg.publicUrl });
    await this.log(`🛠 /setup-serveur appliqué : ${r.summary}`);
    await this.log(
      `📜 Règles : ${r.rules.changed} modifiée(s), message ${r.rules.messageId ?? '—'} ; écran Règles de Discord à coller à la main (Paramètres du serveur → Règles).`,
    );
    return { ...r, rulesPasteText: r.rules.pasteText };
  }

  async announce(a: AnnouncePayload) {
    const m = announcementMessage(a, this.cfg.publicUrl);
    const ch = this.channel(m.channel);
    if (!ch) throw new Error(`#${m.channel} introuvable (lance /setup-serveur)`);
    const role = m.pingRole ? ch.guild.roles.cache.find((r) => r.name === 'Annonces') : undefined;
    const embed = new EmbedBuilder()
      .setAuthor(m.embed.author)
      .setTitle(m.embed.title)
      .setDescription(m.embed.description)
      .setColor(m.embed.color)
      .setFooter({ text: m.embed.footer });
    if (m.embed.image) embed.setImage(m.embed.image);
    const msg = await ch.send({
      content:
        [m.content, m.pingEveryone ? '@everyone' : null, role ? `<@&${role.id}>` : null]
          .filter(Boolean)
          .join('\n') || undefined,
      embeds: [embed],
      components: m.button
        ? [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setStyle(ButtonStyle.Link)
                .setLabel(m.button.label)
                .setURL(m.button.url),
            ),
          ]
        : [],
      allowedMentions: {
        roles: role ? [role.id] : [],
        parse: m.pingEveryone ? ['everyone'] : [],
      },
    });
    if (!a.test && (ch.type as ChannelType) === ChannelType.GuildAnnouncement)
      await msg.crosspost().catch(() => undefined);
    await this.log(
      `${a.test ? '🧪 test d’annonce' : '📣 annonce'} « ${a.title} » par ${a.by} → #${m.channel} (message ${msg.id})`,
    );
  }

  /**
   * Ce Discord est-il sur le serveur ? Seul « membre ou compte inconnu » veut dire non : une
   * panne de Discord remonte en erreur, jamais en « pas membre ».
   */
  async isMember(discordId: string): Promise<boolean> {
    try {
      await this.requireGuild().members.fetch(discordId);
      return true;
    } catch (e) {
      if (
        e instanceof DiscordAPIError &&
        (e.code === RESTJSONErrorCodes.UnknownMember || e.code === RESTJSONErrorCodes.UnknownUser)
      )
        return false;
      throw e;
    }
  }

  /**
   * Rôles d'un membre recalculés sur son compte principal (API) : les rôles gérés par le bot
   * sont ajoutés ou retirés, les autres ne sont jamais touchés. Vrai si le membre existe.
   */
  async syncRoles(discordId: string): Promise<boolean> {
    const guild = this.requireGuild();
    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) return false;
    const { roles } = await this.api.roles(discordId).catch((e) => {
      if (e instanceof GameApiError && e.status === 404) return { roles: [] as string[] };
      throw e;
    });
    const wanted = new Set(
      roles.map((k) => roleName(this.layout, k)).filter((x): x is string => !!x),
    );
    const managed = managedRoleNames(
      this.layout,
      guild.roles.cache.map((r) => r.name),
    );
    // Rôle de faction absent : créé à la volée.
    for (const name of wanted) {
      if (
        !guild.roles.cache.some((r) => r.name === name) &&
        name.startsWith(this.layout.factionRolePrefix)
      ) {
        await guild.roles.create({ name });
        managed.add(name);
      }
    }
    const add = guild.roles.cache.filter(
      (r) => wanted.has(r.name) && !member.roles.cache.has(r.id),
    );
    const remove = member.roles.cache.filter((r) => managed.has(r.name) && !wanted.has(r.name));
    if (add.size) await member.roles.add([...add.values()], 'Pixpedia : rôles du compte principal');
    if (remove.size)
      await member.roles.remove([...remove.values()], 'Pixpedia : rôles du compte principal');
    return true;
  }

  async syncAllRoles(): Promise<number> {
    const guild = this.requireGuild();
    const members = await guild.members.fetch();
    let n = 0;
    for (const m of members.values()) {
      if (m.user.bot) continue;
      try {
        if (await this.syncRoles(m.id)) n++;
      } catch (e) {
        recordError(`roles ${m.id} : ${(e as Error).message}`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    await this.log(`🔁 rôles recalculés pour ${n} membre(s)`);
    return n;
  }

  private async welcome(member: GuildMember) {
    await member
      .send({
        embeds: [
          // Message signé Pix, la mascotte (décision du 25/10).
          new EmbedBuilder()
            .setAuthor({
              name: 'Pix',
              iconURL: `${this.cfg.publicUrl.replace(/\/$/, '')}/brand/pix-mascotte-avatar-512.png`,
            })
            .setTitle('Salut, moi c’est Pix ! Bienvenue sur le Discord Pixpedia.')
            .setDescription(
              'Lis #règles et réagis avec ✅ pour entrer. Lie ensuite ton compte dans le jeu (Profil → « Mes comptes liés ») : rôles, commandes du bot et quêtes Discord t’attendent.\n\n' +
                PASSWORD_NOTICE,
            )
            .setFooter({ text: 'Pix, ton guide dans Pixpedia' })
            .setColor(0x4fe3d1),
        ],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel('Lier mon compte')
              .setURL(`${this.cfg.publicUrl.replace(/\/$/, '')}/moi/comptes-lies`),
          ),
        ],
      })
      .catch(() => undefined);
    await this.syncRoles(member.id).catch(() => undefined);
  }

  /** ✅ sur le message des règles : rôle « Membre » (le reste du serveur devient visible). */
  private async onReaction(
    messageId: string,
    emoji: string | null,
    userId: string,
    added: boolean,
  ) {
    const rules = this.layout.pinned.find((p) => p.verifyReaction);
    if (!rules || emoji !== rules.verifyReaction || userId === this.client.user?.id) return;
    const ch = this.channel('règles');
    const pins = await ch?.messages.fetchPinned().catch(() => null);
    const isRules = pins?.some(
      (m) => m.id === messageId && m.embeds[0]?.footer?.text === `pixpedia:${rules.key}`,
    );
    if (!isRules) return;
    const guild = this.requireGuild();
    const member = await guild.members.fetch(userId).catch(() => null);
    const role = guild.roles.cache.find(
      (r) => r.name === this.layout.roles.find((x) => x.key === 'member')?.name,
    );
    if (!member || !role) return;
    if (added) await member.roles.add(role, 'Règles acceptées');
    else await member.roles.remove(role, 'Règles retirées');
  }

  /** Message privé (rappel de 23 h). */
  async dm(discordId: string, content: string, link?: { label: string; path: string }) {
    const user = await this.client.users.fetch(discordId).catch(() => null);
    if (!user) return false;
    const components = link
      ? [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel(link.label)
              .setURL(`${this.cfg.publicUrl.replace(/\/$/, '')}${link.path}`),
          ),
        ]
      : [];
    return user
      .send({ content, components })
      .then(() => true)
      .catch(() => false);
  }
}

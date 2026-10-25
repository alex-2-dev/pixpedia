import {
  ActionRowBuilder,
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  OverwriteType,
  PermissionFlagsBits,
  type CategoryChannel,
  type Guild,
  type GuildBasedChannel,
  type OverwriteResolvable,
  type PermissionResolvable,
  type Role,
  type TextChannel,
} from 'discord.js';
import { rulesBody, rulesPasteText, type Layout, type LayoutChannel } from './layout';
import {
  AUTOMOD_RULES,
  planSetup,
  summarize,
  type GuildSnapshot,
  type SetupChange,
} from './setup-plan';

/**
 * `/setup-serveur`, partie Discord : lit l'état du serveur (`readGuild`) et applique le plan
 * (`applySetup`). Idempotent : repère tout par le nom ; ne supprime qu'avec `prune`.
 */
const TYPE_NAME: Partial<Record<ChannelType, string>> = {
  [ChannelType.GuildText]: 'text',
  [ChannelType.GuildAnnouncement]: 'announcement',
  [ChannelType.GuildVoice]: 'voice',
  [ChannelType.GuildForum]: 'forum',
};
const PIN_FOOTER = 'pixpedia:';

/** Clé d'un rôle de la structure (pour décrire les permissions), `everyone` pour @everyone. */
function roleKeys(guild: Guild, layout: Layout) {
  const byId = new Map<string, string>([[guild.id, 'everyone']]);
  for (const r of layout.roles) {
    const role = guild.roles.cache.find((x) => x.name === r.name);
    if (role) byId.set(role.id, r.key);
  }
  return byId;
}

function describeOverwrites(channel: GuildBasedChannel, keys: Map<string, string>): string {
  if (!('permissionOverwrites' in channel)) return '';
  const out: string[] = [];
  for (const o of channel.permissionOverwrites.cache.values()) {
    const key = keys.get(o.id);
    if (!key) continue;
    if (o.allow.has(PermissionFlagsBits.ViewChannel)) out.push(`${key}:view`);
    if (o.deny.has(PermissionFlagsBits.ViewChannel)) out.push(`${key}:hide`);
    if (o.deny.has(PermissionFlagsBits.SendMessages)) out.push(`${key}:noSend`);
    if (o.allow.has(PermissionFlagsBits.SendMessages)) out.push(`${key}:send`);
  }
  // Pas de réglage pour @everyone = visible de tous.
  if (!out.some((x) => x.startsWith('everyone:view') || x.startsWith('everyone:hide')))
    out.push('everyone:view');
  return out.join(',');
}

export async function readGuild(
  guild: Guild,
  layout: Layout,
  botUserId: string,
): Promise<GuildSnapshot> {
  await guild.roles.fetch();
  const channels = await guild.channels.fetch();
  const keys = roleKeys(guild, layout);
  const snapshot: GuildSnapshot = {
    roles: guild.roles.cache.map((r) => ({
      name: r.name,
      color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : null,
      hoist: r.hoist,
      managedByBot: !r.managed && r.id !== guild.id,
    })),
    categories: [],
    channels: [],
    pinned: [],
    automod: [],
  };
  for (const ch of channels.values()) {
    if (!ch) continue;
    if (ch.type === ChannelType.GuildCategory) {
      snapshot.categories.push({ name: ch.name, overwrites: describeOverwrites(ch, keys) });
      continue;
    }
    snapshot.channels.push({
      name: ch.name,
      parent: ch.parent?.name ?? null,
      type: TYPE_NAME[ch.type] ?? 'other',
      slowmode: 'rateLimitPerUser' in ch ? (ch.rateLimitPerUser ?? 0) : 0,
      overwrites: describeOverwrites(ch, keys),
      tags: ch.type === ChannelType.GuildForum ? ch.availableTags.map((t) => t.name) : undefined,
    });
    if (ch.isTextBased() && 'messages' in ch) {
      const pins = await ch.messages.fetchPinned().catch(() => null);
      for (const m of pins?.values() ?? []) {
        const footer = m.author.id === botUserId ? m.embeds[0]?.footer?.text : undefined;
        if (footer?.startsWith(PIN_FOOTER)) {
          snapshot.pinned.push({
            channel: ch.name,
            key: footer.slice(PIN_FOOTER.length),
            body: m.embeds[0]?.description ?? '',
          });
        }
      }
    }
  }
  const rules = await guild.autoModerationRules.fetch().catch(() => null);
  snapshot.automod = [...(rules?.values() ?? [])].map((r) => r.name);
  return snapshot;
}

function overwrites(
  guild: Guild,
  layout: Layout,
  visibility: string,
  readOnly: boolean,
): OverwriteResolvable[] {
  const role = (key: string) =>
    guild.roles.cache.find((r) => r.name === layout.roles.find((x) => x.key === key)?.name);
  const out: OverwriteResolvable[] = [];
  // Un seul réglage par rôle : les droits d'un même rôle sont regroupés.
  const allow = (r: Role | undefined, ...perms: PermissionResolvable[]) => {
    if (!r) return;
    const cur = out.find((o) => o.id === r.id) as { allow?: PermissionResolvable[] } | undefined;
    if (cur) cur.allow = [...new Set([...((cur.allow as PermissionResolvable[]) ?? []), ...perms])];
    else out.push({ id: r.id, type: OverwriteType.Role, allow: perms });
  };
  if (visibility === 'everyone') {
    out.push({ id: guild.id, type: OverwriteType.Role, allow: [PermissionFlagsBits.ViewChannel] });
  } else if (visibility === 'members') {
    out.push({ id: guild.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] });
    allow(role('member'), PermissionFlagsBits.ViewChannel);
  } else {
    out.push({ id: guild.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] });
    allow(role(visibility.slice('role:'.length)), PermissionFlagsBits.ViewChannel);
    allow(role('staff'), PermissionFlagsBits.ViewChannel);
  }
  if (readOnly) {
    const everyone = out.find((o) => o.id === guild.id) as { deny?: PermissionResolvable[] };
    everyone.deny = [
      ...((everyone.deny as PermissionResolvable[]) ?? []),
      PermissionFlagsBits.SendMessages,
    ];
    allow(role('bot'), PermissionFlagsBits.SendMessages, PermissionFlagsBits.ViewChannel);
    allow(role('staff'), PermissionFlagsBits.SendMessages, PermissionFlagsBits.ViewChannel);
  }
  return out;
}

const CHANNEL_TYPE: Record<NonNullable<LayoutChannel['type']>, ChannelType> = {
  text: ChannelType.GuildText,
  announcement: ChannelType.GuildAnnouncement,
  voice: ChannelType.GuildVoice,
  forum: ChannelType.GuildForum,
};

/**
 * Applique le plan sur le serveur et renvoie les changements faits. Les salons d'annonce et
 * les forums demandent un serveur « Communauté » : sinon ils sont créés en salons texte.
 */
export async function applySetup(
  guild: Guild,
  layout: Layout,
  botUserId: string,
  opts: { prune?: boolean; publicUrl: string },
): Promise<{
  changes: SetupChange[];
  summary: string;
  rules: { changed: number; messageId: string | null; pasteText: string };
}> {
  const snapshot = await readGuild(guild, layout, botUserId);
  const plan = planSetup(layout, snapshot, opts);
  const rulesResult = {
    changed: countRuleChanges(snapshot.pinned.find((p) => p.key === 'rules')?.body ?? '', layout),
    messageId: null as string | null,
    pasteText: rulesPasteText(layout.rules),
  };
  const todo = (kind: SetupChange['kind'], name: string) =>
    plan.find((c) => c.kind === kind && c.name === name && c.action !== 'keep');

  // 1. Rôles (dans l'ordre du fichier : les premiers au-dessus).
  for (const r of layout.roles) {
    const change = todo('role', r.name);
    if (!change) continue;
    const data = {
      name: r.name,
      color: (r.color ?? 0) as `#${string}` | 0,
      hoist: !!r.hoist,
      permissions: (r.permissions ?? []).map(
        (p) => PermissionFlagsBits[p as keyof typeof PermissionFlagsBits],
      ),
      mentionable: false,
    };
    const cur = guild.roles.cache.find((x) => x.name === r.name);
    if (cur) await cur.edit(data);
    else await guild.roles.create(data);
  }

  // 2. Catégories et salons, avec leurs permissions.
  for (const c of layout.categories) {
    let cat = guild.channels.cache.find(
      (x) => x.type === ChannelType.GuildCategory && x.name === c.name,
    ) as CategoryChannel | undefined;
    const catOver = overwrites(guild, layout, c.visibility, false);
    if (!cat)
      cat = await guild.channels.create({
        name: c.name,
        type: ChannelType.GuildCategory,
        permissionOverwrites: catOver,
      });
    else if (todo('permission', c.name)) await cat.permissionOverwrites.set(catOver);
    for (const ch of c.channels) {
      const label = ch.type === 'voice' ? ch.name : `#${ch.name}`;
      const change = todo('channel', label);
      if (!change) continue;
      const base = {
        name: ch.name,
        parent: cat.id,
        permissionOverwrites: overwrites(guild, layout, c.visibility, !!ch.readOnly),
        rateLimitPerUser: ch.slowmode ?? 0,
      };
      const cur = guild.channels.cache.find(
        (x) => x.name === ch.name && x.type !== ChannelType.GuildCategory,
      );
      if (cur && 'edit' in cur) {
        await cur.edit({
          parent: cat.id,
          permissionOverwrites: base.permissionOverwrites,
          ...(ch.type === 'voice' ? {} : { rateLimitPerUser: base.rateLimitPerUser }),
        });
        if (ch.tags && cur.type === ChannelType.GuildForum) {
          await cur.setAvailableTags(ch.tags.map((name) => ({ name })));
        }
        continue;
      }
      const type = CHANNEL_TYPE[ch.type ?? 'text'];
      try {
        await guild.channels.create({
          ...base,
          type: type as ChannelType.GuildText,
          ...(type === ChannelType.GuildForum && ch.tags
            ? { availableTags: ch.tags.map((name) => ({ name })) }
            : {}),
          ...(type === ChannelType.GuildVoice ? { rateLimitPerUser: undefined } : {}),
        });
      } catch {
        // Serveur non « Communauté » : annonces et forums en salons texte.
        await guild.channels.create({ ...base, type: ChannelType.GuildText });
      }
    }
  }
  if (opts.prune) {
    for (const c of plan.filter((x) => x.action === 'delete')) {
      if (c.kind === 'channel')
        await guild.channels.cache
          .find((x) => `#${x.name}` === c.name)
          ?.delete('setup-serveur --prune');
      if (c.kind === 'category')
        await guild.channels.cache.find((x) => x.name === c.name)?.delete('setup-serveur --prune');
      if (c.kind === 'role')
        await guild.roles.cache.find((x) => x.name === c.name)?.delete('setup-serveur --prune');
    }
  }

  // 3. Messages épinglés (règles avec ✅, lier mon compte avec un bouton, mot de passe).
  await guild.channels.fetch();
  for (const m of layout.pinned) {
    for (const channelName of m.channel) {
      const change = todo('message', `${m.title} (#${channelName})`);
      if (!change) continue;
      const channel = guild.channels.cache.find(
        (x) => x.name === channelName && x.isTextBased(),
      ) as TextChannel | undefined;
      if (!channel) continue;
      const embed = new EmbedBuilder()
        .setTitle(m.title)
        .setDescription(m.body)
        .setColor(0x4fe3d1)
        .setFooter({ text: `${PIN_FOOTER}${m.key}` });
      // Règles signées Pix, la mascotte (avatar).
      if (m.key === 'rules') {
        embed.setAuthor({
          name: 'Pix',
          iconURL: `${opts.publicUrl.replace(/\/$/, '')}/brand/pix-mascotte-avatar-512.png`,
        });
      }
      const components = m.button
        ? [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setStyle(ButtonStyle.Link)
                .setLabel(m.button.label)
                .setURL(`${opts.publicUrl.replace(/\/$/, '')}${m.button.path}`),
            ),
          ]
        : [];
      const pins = await channel.messages.fetchPinned();
      const old = pins.find(
        (x) => x.author.id === botUserId && x.embeds[0]?.footer?.text === `${PIN_FOOTER}${m.key}`,
      );
      // Retrouvé par sa clé : modifié sur place, jamais republié en double.
      if (old) {
        await old.edit({ embeds: [embed], components });
        if (m.key === 'rules') rulesResult.messageId = old.id;
      } else {
        const msg = await channel.send({ embeds: [embed], components });
        await msg.pin();
        if (m.verifyReaction) await msg.react(m.verifyReaction);
        if (m.key === 'rules') rulesResult.messageId = msg.id;
      }
    }
  }

  // 4. AutoMod : mots, mentions de masse, liens hors des salons autorisés, spam.
  const existing = await guild.autoModerationRules.fetch();
  const block = [{ type: AutoModerationActionType.BlockMessage }];
  const staff = guild.roles.cache
    .filter((r) => r.name === 'Staff' || r.name === 'Modérateur')
    .map((r) => r.id);
  const linkChannels = guild.channels.cache
    .filter((c) => layout.linkChannels.includes(c.name))
    .map((c) => c.id);
  const rules = [
    {
      name: AUTOMOD_RULES[0]!,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { keywordFilter: layout.automod.blockedWords.map((w) => `*${w}*`) },
    },
    {
      name: AUTOMOD_RULES[1]!,
      triggerType: AutoModerationRuleTriggerType.MentionSpam,
      triggerMetadata: { mentionTotalLimit: layout.automod.mentionLimit },
    },
    {
      name: AUTOMOD_RULES[2]!,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      // Pas de « (?!…) » : le moteur de Discord (Rust) ne le gère pas. Le site passe par allowList.
      // Exception ancrée au début du lien : « https://evil.com/?alex2-server.fr » reste bloqué.
      triggerMetadata: {
        regexPatterns: ['https?://\\S+'],
        allowList: [
          'https://alex2-server.fr',
          'https://alex2-server.fr/*',
          'https://www.alex2-server.fr',
          'https://www.alex2-server.fr/*',
        ],
      },
      exemptChannels: linkChannels,
    },
    {
      name: AUTOMOD_RULES[3]!,
      triggerType: AutoModerationRuleTriggerType.Spam,
      triggerMetadata: {},
    },
    {
      // Demande de mot de passe (lien ou MP) : alerte dans #alertes, sans blocage ni sanction.
      name: AUTOMOD_RULES[4]!,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { regexPatterns: PASSWORD_PATTERNS },
      alert: true,
    },
  ];
  const alertsChannel = guild.channels.cache.find((c) => c.name === 'alertes')?.id;
  for (const { alert, ...r } of rules as ((typeof rules)[number] & { alert?: boolean })[]) {
    // Règle « alerte » : message dans #alertes seulement (jamais de blocage ni de sanction).
    if (alert && !alertsChannel) continue;
    const actions = alert
      ? [
          {
            type: AutoModerationActionType.SendAlertMessage,
            metadata: { channel: alertsChannel! },
          },
        ]
      : block;
    const cur = [...existing.values()].find((x) => x.name === r.name);
    if (cur) {
      // Règle déjà là : tout est remis comme prévu (filtre, exceptions, blocage, activée), sans la recréer.
      await cur
        .edit({
          triggerMetadata: r.triggerMetadata,
          exemptChannels: r.exemptChannels ?? [],
          exemptRoles: staff,
          actions,
          enabled: true,
        })
        .catch((err: unknown) =>
          console.error(`[setup] AutoMod « ${r.name} » non mise à jour :`, (err as Error).message),
        );
      continue;
    }
    await guild.autoModerationRules
      .create({
        ...r,
        eventType: AutoModerationRuleEventType.MessageSend,
        actions,
        enabled: true,
        exemptRoles: staff,
      })
      .catch((err: unknown) =>
        console.error(`[setup] AutoMod « ${r.name} » refusée :`, (err as Error).message),
      );
  }
  return { changes: plan, summary: summarize(plan, true), rules: rulesResult };
}

/**
 * « mot de passe », « password » ou « mdp » avec un lien ou une demande en MP, dans les deux
 * ordres. Expressions compatibles avec le moteur de Discord (Rust, sans `(?!…)`), 260 car. max.
 */
export const PASSWORD_PATTERNS = [
  '(?i)(mot de passe|password|mdp).{0,80}(https?://|discord\\.gg|\\bmp\\b|\\bdm\\b|en priv|message priv)',
  '(?i)(https?://|discord\\.gg|\\bmp\\b|\\bdm\\b|en priv|message priv).{0,80}(mot de passe|password|mdp)',
];

/** Nombre de règles modifiées entre le message en place et les règles voulues. */
export function countRuleChanges(oldBody: string, layout: Layout): number {
  if (!oldBody) return layout.rules.fr.length + layout.rules.en.length;
  const lines = (body: string) => body.split('\n').filter((l) => /^\*\*\d+\.\*\*/.test(l));
  const before = lines(oldBody);
  const after = lines(rulesBody(layout.rules));
  let n = Math.abs(before.length - after.length);
  for (let i = 0; i < Math.min(before.length, after.length); i++) if (before[i] !== after[i]) n++;
  return n;
}

/** Aperçu sans rien toucher. */
export async function previewSetup(guild: Guild, layout: Layout, botUserId: string, prune = false) {
  const changes = planSetup(layout, await readGuild(guild, layout, botUserId), { prune });
  return { changes, summary: summarize(changes) };
}

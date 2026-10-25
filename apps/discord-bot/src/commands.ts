import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { GameApiError, type Accounts, type GameApi } from './api';

/**
 * Commandes du bot (§25.3.4). Les gestionnaires renvoient une réponse décrite en données
 * (`BotReply`), envoyée par `discord.ts` : testables sans Discord. Le bot ne fait jamais
 * d'action de jeu : il renvoie vers le jeu avec un lien.
 */
export interface BotReply {
  content?: string;
  embed?: {
    title: string;
    description?: string;
    fields?: { name: string; value: string; inline?: boolean }[];
    color?: number;
    image?: string;
    /** Pied de page (ex. le rappel « jamais ton mot de passe » de /lier). */
    footer?: string;
  };
  /** Image jointe (PNG rendu par le jeu). */
  file?: { name: string; data: Buffer };
  /** Boutons : liens vers le jeu, ou actions du bot (`customId`). */
  buttons?: (
    { label: string; url: string } | { label: string; customId: string; danger?: boolean }
  )[];
  /** Visible du seul joueur (réponses personnelles). */
  ephemeral: boolean;
}

export interface CommandInput {
  discordId: string;
  username: string;
  options: Record<string, string | number | boolean | undefined>;
  /** Membre mentionné (`/profil @joueur`). */
  target?: { discordId: string; username: string };
}

export interface Ctx {
  api: GameApi;
  publicUrl: string;
}

const RARITY_COLOR: Record<string, number> = {
  starter: 0x8a93a6,
  bonus: 0x3fb27f,
  combo: 0x3d8bff,
  boss: 0xa05cff,
  final: 0xff8a3d,
  hof: 0xffd23f,
};
const RARITY_NAME: Record<string, string> = {
  starter: 'Starter',
  bonus: 'Bonus',
  combo: 'Combo',
  boss: 'Boss',
  final: 'Boss final',
  hof: 'Hall of Fame',
};
const FINISH_NAME: Record<string, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  arena: 'Arène',
};

const url = (ctx: Ctx, path: string) => `${ctx.publicUrl.replace(/\/$/, '')}${path}`;
const ts = (iso: string | null | undefined) =>
  iso ? `<t:${Math.floor(new Date(iso).getTime() / 1000)}:R>` : '—';

export const NOT_LINKED: (ctx: Ctx) => BotReply = (ctx) => ({
  content:
    'Ton Discord n’est lié à aucun compte Pixpedia. Lie-le dans le jeu : Profil → « Mes comptes liés ».',
  buttons: [{ label: 'Lier mon compte', url: url(ctx, '/moi/comptes-lies') }],
  ephemeral: true,
});

/** Erreurs de l'API traduites ; `null` si l'erreur n'est pas connue (elle remonte au journal). */
export function errorReply(ctx: Ctx, err: unknown): BotReply | null {
  if (!(err instanceof GameApiError)) return null;
  if (err.code === 'discord_not_linked') return NOT_LINKED(ctx);
  const text: Record<string, string> = {
    api_offline: 'Le jeu ne répond pas pour l’instant. Réessaie dans un moment.',
    link_not_found: 'Ce compte ne fait pas partie de tes comptes liés.',
    primary_once_per_season: 'Tu as déjà changé de compte principal cette saison.',
    account_banned: 'Ce compte est suspendu.',
    player_not_found: 'Joueur introuvable.',
    no_season: 'Pas de saison en cours.',
    renderer_unavailable: 'L’image n’est pas disponible pour l’instant.',
  };
  return { content: text[err.code] ?? 'Une erreur est survenue.', ephemeral: true };
}

async function myAccounts(ctx: Ctx, discordId: string): Promise<Accounts | null> {
  try {
    return await ctx.api.accounts(discordId);
  } catch (err) {
    if (err instanceof GameApiError && err.code === 'discord_not_linked') return null;
    throw err;
  }
}

const activeName = (a: Accounts) =>
  a.accounts.find((x) => x.userId === a.activeUserId)?.username ?? '—';

/** Compte désigné par une option (pseudo ou identifiant de l'autocomplétion). */
const pick = (a: Accounts, value: string | number | boolean | undefined) =>
  a.accounts.find(
    (x) =>
      String(x.userId) === String(value) ||
      x.username.toLowerCase() === String(value ?? '').toLowerCase(),
  );

/** Rappel de sécurité (règle 11), en pied de page de chaque réponse de /lier (25/10). */
export const PASSWORD_NOTICE =
  '🔒 Pixpedia ne te demandera jamais ton mot de passe, ni par MP ni sur le site. Ne le donne à personne, même à quelqu’un qui dit être du staff.';

export const handlers: Record<string, (ctx: Ctx, input: CommandInput) => Promise<BotReply>> = {
  async lier(ctx) {
    return {
      embed: {
        title: 'Lier mon compte Pixpedia',
        description:
          'La liaison se fait dans le jeu : Profil → « Mes comptes liés » → « Lier mon Discord ». Jusqu’à 5 comptes Pixpedia par Discord.',
        footer: PASSWORD_NOTICE,
      },
      buttons: [{ label: 'Ouvrir « Mes comptes liés »', url: url(ctx, '/moi/comptes-lies') }],
      ephemeral: true,
    };
  },

  async delier(ctx) {
    return {
      content:
        'Pour délier un compte, passe par le jeu : Profil → « Mes comptes liés » → « Délier ce compte ».',
      buttons: [{ label: 'Mes comptes liés', url: url(ctx, '/moi/comptes-lies') }],
      ephemeral: true,
    };
  },

  async comptes(ctx, input) {
    const a = await myAccounts(ctx, input.discordId);
    if (!a) return NOT_LINKED(ctx);
    const lines = a.accounts.map(
      (x) =>
        `${x.isPrimary ? '★' : '·'} **${x.username}**${x.userId === a.activeUserId ? ' — actif pour le bot' : ''}${x.banned ? ' (suspendu)' : ''}`,
    );
    return {
      embed: {
        title: `Comptes liés à ${a.username}`,
        description: lines.join('\n'),
        fields: [
          {
            name: 'Compte principal',
            value:
              a.primaryChangesLeft === null
                ? 'Changement libre hors saison.'
                : `Encore ${a.primaryChangesLeft} changement(s) cette saison (/principal).`,
          },
        ],
        color: 0x4fe3d1,
      },
      ephemeral: true,
    };
  },

  async switch(ctx, input) {
    const a = await myAccounts(ctx, input.discordId);
    if (!a) return NOT_LINKED(ctx);
    const target = pick(a, input.options.compte);
    if (!target)
      return { content: 'Choisis un de tes comptes liés dans la liste.', ephemeral: true };
    const after = await ctx.api.setActive(input.discordId, target.userId);
    return {
      content: `Compte actif pour le bot : **${activeName(after)}**. Sur le site, rien ne change.`,
      ephemeral: true,
    };
  },

  async principal(ctx, input) {
    const a = await myAccounts(ctx, input.discordId);
    if (!a) return NOT_LINKED(ctx);
    const target = pick(a, input.options.compte);
    if (!target)
      return { content: 'Choisis un de tes comptes liés dans la liste.', ephemeral: true };
    if (target.isPrimary)
      return { content: `**${target.username}** est déjà ton compte principal.`, ephemeral: true };
    if (a.primaryChangesLeft === 0)
      return { content: 'Tu as déjà changé de compte principal cette saison.', ephemeral: true };
    return {
      content: `Faire de **${target.username}** ton compte principal ? Seul le principal est classé et reçoit les récompenses par personne. ${
        a.primaryChangesLeft === null
          ? 'Hors saison : changement libre.'
          : `Il te restera ${a.primaryChangesLeft - 1} changement(s) cette saison.`
      }`,
      buttons: [
        { label: 'Confirmer', customId: `principal:${target.userId}` },
        { label: 'Annuler', customId: 'cancel', danger: true },
      ],
      ephemeral: true,
    };
  },

  async profil(ctx, input) {
    const self = !input.target || input.target.discordId === input.discordId;
    const who = self ? input.discordId : input.target!.discordId;
    const a = await myAccounts(ctx, who);
    if (!a) {
      return self
        ? NOT_LINKED(ctx)
        : { content: `${input.target!.username} n’a pas lié de compte Pixpedia.`, ephemeral: true };
    }
    // Soi : le compte actif du bot ; un autre joueur : son compte principal.
    const userId = self ? a.activeUserId : a.primaryUserId;
    if (!userId) return { content: 'Aucun compte utilisable.', ephemeral: true };
    const p = await ctx.api.profile(userId, input.discordId);
    if (!self && !p.public)
      return { content: `Le profil de ${p.username} est privé.`, ephemeral: true };
    const reply: BotReply = {
      embed: {
        title: p.level ? `${p.username} · niveau ${p.level}` : p.username,
        color: 0x4fe3d1,
        image: 'attachment://profil.png',
      },
      buttons: [
        { label: 'Voir dans le jeu', url: url(ctx, `/joueur/${encodeURIComponent(p.username)}`) },
      ],
      // Public si le profil l'est (sinon seul son propriétaire le voit).
      ephemeral: !p.public,
    };
    try {
      reply.file = { name: 'profil.png', data: await ctx.api.profilePng(userId) };
    } catch {
      delete reply.embed!.image;
      reply.embed!.description = 'Image indisponible pour l’instant.';
    }
    return reply;
  },

  async carte(ctx, input) {
    const q = String(input.options.nom ?? '').trim();
    if (q.length < 2) return { content: 'Tape au moins 2 lettres du nom du jeu.', ephemeral: true };
    const a = await myAccounts(ctx, input.discordId);
    const { cards } = await ctx.api.cardSearch(q, a?.activeUserId ?? null);
    const card =
      cards.find((c) => String(c.cardId) === String(input.options.nom)) ??
      cards.find((c) => c.name.toLowerCase() === q.toLowerCase()) ??
      cards[0];
    if (!card) return { content: `Aucune carte pour « ${q} ».`, ephemeral: true };
    const editions = card.owned.length
      ? card.owned
          .map((o) => `${o.season ? 'Saison' : (FINISH_NAME[o.finish] ?? o.finish)} ×${o.quantity}`)
          .join(' · ')
      : a
        ? 'Pas encore dans la collection de ton compte actif.'
        : 'Lie ton compte pour voir tes éditions.';
    const reply: BotReply = {
      embed: {
        title: card.name,
        description: `${RARITY_NAME[card.rarity] ?? card.rarity}${card.year ? ` · ${card.year}` : ''}${card.platform ? ` · ${card.platform}` : ''}`,
        fields: [{ name: a ? `Éditions de ${activeName(a)}` : 'Éditions', value: editions }],
        color: RARITY_COLOR[card.rarity] ?? 0x4fe3d1,
      },
      buttons: [{ label: 'Fiche dans le jeu', url: url(ctx, `/carte/${card.cardId}`) }],
      ephemeral: true,
    };
    const copy = card.owned.find((o) => !o.season) ?? card.owned[0];
    if (copy) {
      try {
        reply.file = { name: 'carte.png', data: await ctx.api.cardPng(copy.copyId) };
        reply.embed!.image = 'attachment://carte.png';
      } catch {
        // Sans image : la fiche suffit.
      }
    }
    return reply;
  },

  async packs(ctx, input) {
    const a = await myAccounts(ctx, input.discordId);
    if (!a?.activeUserId) return NOT_LINKED(ctx);
    const p = await ctx.api.packs(a.activeUserId);
    const fields = [
      {
        name: 'Packs classiques',
        value: `${p.classic.available}/${p.classic.max}${p.classic.nextAt ? ` · prochain ${ts(p.classic.nextAt)}` : ' · stock plein'}`,
      },
    ];
    if (p.season) {
      fields.push({
        name: `Packs de saison (${p.season.code})`,
        value: `${p.season.available} aujourd’hui${p.season.expiresAt ? ` · perdus ${ts(p.season.expiresAt)}` : ''}${p.season.nextAt ? ` · prochain ${ts(p.season.nextAt)}` : ''}`,
      });
    }
    return {
      embed: { title: `Packs de ${p.username}`, fields, color: 0x4fe3d1 },
      buttons: [{ label: 'Ouvrir mes packs', url: url(ctx, '/') }],
      ephemeral: true,
    };
  },

  async saison(ctx, input) {
    const a = await myAccounts(ctx, input.discordId);
    if (!a?.activeUserId) return NOT_LINKED(ctx);
    const s = await ctx.api.season(a.activeUserId);
    return {
      embed: {
        title: `${s.code} · ${s.name}`,
        fields: [
          {
            name: 'Set de saison',
            value: `${s.set.owned}/${s.set.total}${s.set.completedAt ? ' · terminé ✅' : ''}`,
            inline: true,
          },
          { name: 'Passe', value: `Palier ${s.pass.tier}/${s.pass.tiers}`, inline: true },
          {
            name: 'Classement',
            value: s.rank ? `${s.rank}e sur ${s.participants}` : 'Pas encore classé',
            inline: true,
          },
        ],
        color: 0x4fe3d1,
      },
      buttons: [{ label: 'Page Saison', url: url(ctx, '/saison') }],
      ephemeral: true,
    };
  },

  async classement(ctx, input) {
    const a = await myAccounts(ctx, input.discordId);
    const b = await ctx.api.leaderboard(a?.primaryUserId ?? null);
    if (!b.season) return { content: 'Pas de saison en cours.', ephemeral: true };
    const top = b.top.length
      ? b.top.map((e) => `**${e.rank}.** ${e.username}`).join('\n')
      : 'Personne n’a encore fini le set.';
    return {
      embed: {
        title: `Classement ${b.season} · les plus rapides à finir le set`,
        description: top,
        fields: a
          ? [
              {
                name: 'Ta position',
                value: b.me ? `${b.me}e` : 'Pas encore classé (compte principal)',
              },
            ]
          : [],
        color: 0xffd23f,
      },
      ephemeral: false,
    };
  },

  async prono(ctx) {
    const { matches } = await ctx.api.openPredictions();
    if (!matches.length)
      return { content: 'Aucun match ouvert aux pronostics pour l’instant.', ephemeral: true };
    const shown = matches.slice(0, 5);
    return {
      embed: {
        title: 'Matchs ouverts aux pronostics',
        description: shown
          .map(
            (m) => `**${m.eventName}** · ${m.phase} : ${m.teamA} – ${m.teamB} · ${ts(m.startsAt)}`,
          )
          .join('\n'),
        color: 0x3d8bff,
      },
      buttons: shown.map((m) => ({
        label: `Pronostiquer ${m.teamA} – ${m.teamB}`.slice(0, 80),
        url: url(ctx, m.path),
      })),
      ephemeral: true,
    };
  },
};

/** Boutons du bot (confirmation de /principal). */
export async function handleButton(
  ctx: Ctx,
  discordId: string,
  customId: string,
): Promise<BotReply> {
  if (customId === 'cancel') return { content: 'Annulé.', ephemeral: true };
  const m = /^principal:(\d+)$/.exec(customId);
  if (!m) return { content: 'Action inconnue.', ephemeral: true };
  const after = await ctx.api.setPrimary(discordId, Number(m[1]));
  const primary = after.accounts.find((x) => x.isPrimary);
  return { content: `Compte principal : **${primary?.username ?? '—'}** ★`, ephemeral: true };
}

/** Autocomplétion : comptes liés (/switch, /principal), noms de cartes (/carte). */
export async function autocomplete(ctx: Ctx, discordId: string, command: string, value: string) {
  if (command === 'switch' || command === 'principal') {
    const a = await myAccounts(ctx, discordId).catch(() => null);
    return (a?.accounts ?? [])
      .filter((x) => !x.banned && x.username.toLowerCase().includes(value.toLowerCase()))
      .slice(0, 25)
      .map((x) => ({ name: `${x.isPrimary ? '★ ' : ''}${x.username}`, value: String(x.userId) }));
  }
  if (command === 'carte' && value.trim().length >= 2) {
    const { cards } = await ctx.api.cardSearch(value.trim(), null).catch(() => ({ cards: [] }));
    return cards.slice(0, 25).map((c) => ({
      name: `${c.name} (${RARITY_NAME[c.rarity] ?? c.rarity})`.slice(0, 100),
      value: String(c.cardId),
    }));
  }
  return [];
}

/** Définitions envoyées à Discord (commandes du serveur). */
export function commandDefinitions() {
  const staff = PermissionFlagsBits.Administrator;
  return [
    new SlashCommandBuilder()
      .setName('lier')
      .setDescription('Lier ton compte Pixpedia (dans le jeu)'),
    new SlashCommandBuilder()
      .setName('comptes')
      .setDescription('Tes comptes liés, le principal ★ et le compte actif'),
    new SlashCommandBuilder()
      .setName('switch')
      .setDescription('Changer le compte utilisé par le bot')
      .addStringOption((o) =>
        o.setName('compte').setDescription('Compte lié').setRequired(true).setAutocomplete(true),
      ),
    new SlashCommandBuilder()
      .setName('principal')
      .setDescription('Choisir ton compte principal (une fois par saison)')
      .addStringOption((o) =>
        o.setName('compte').setDescription('Compte lié').setRequired(true).setAutocomplete(true),
      ),
    new SlashCommandBuilder().setName('delier').setDescription('Délier un compte (dans le jeu)'),
    new SlashCommandBuilder()
      .setName('profil')
      .setDescription('Carte de profil : vitrine, rang, saison')
      .addUserOption((o) => o.setName('joueur').setDescription('Un autre joueur (profil public)')),
    new SlashCommandBuilder()
      .setName('carte')
      .setDescription('Une carte et tes éditions')
      .addStringOption((o) =>
        o.setName('nom').setDescription('Nom du jeu').setRequired(true).setAutocomplete(true),
      ),
    new SlashCommandBuilder()
      .setName('packs')
      .setDescription('Ton stock de packs et les packs de saison du jour'),
    new SlashCommandBuilder().setName('saison').setDescription('Ta saison : set, passe, rang'),
    new SlashCommandBuilder()
      .setName('classement')
      .setDescription('Top 10 de la saison et ta position'),
    new SlashCommandBuilder().setName('prono').setDescription('Matchs ouverts aux pronostics'),
    new SlashCommandBuilder()
      .setName('setup-serveur')
      .setDescription('(Staff) Créer ou mettre à jour le serveur')
      .setDefaultMemberPermissions(staff)
      .addStringOption((o) =>
        o
          .setName('mode')
          .setDescription('Aperçu ou application')
          .setRequired(true)
          .addChoices({ name: 'aperçu', value: 'preview' }, { name: 'appliquer', value: 'apply' }),
      )
      .addBooleanOption((o) =>
        o.setName('prune').setDescription('Supprimer ce qui n’est plus dans la configuration'),
      ),
    new SlashCommandBuilder()
      .setName('pix-staff')
      .setDescription('(Staff) Règles, annonce de test, état du bot, setup')
      .setDefaultMemberPermissions(staff)
      .addSubcommand((c) =>
        c
          .setName('regles')
          .setDescription('Règles en vigueur et texte de l’écran Règles de Discord')
          .addBooleanOption((o) =>
            o.setName('appliquer').setDescription('Mettre à jour #règles sur le serveur'),
          ),
      )
      .addSubcommand((c) =>
        c
          .setName('annonce-test')
          .setDescription('Envoyer une annonce de test dans #staff-annonces-test')
          .addStringOption((o) =>
            o.setName('titre').setDescription('Titre').setRequired(true).setMaxLength(120),
          )
          .addStringOption((o) =>
            o.setName('message').setDescription('Message').setRequired(true).setMaxLength(1800),
          )
          .addStringOption((o) =>
            o.setName('bouton').setDescription('Texte du bouton (facultatif)').setMaxLength(60),
          )
          .addStringOption((o) =>
            o
              .setName('lien')
              .setDescription('Lien du bouton (ex. /moi/comptes-lies)')
              .setMaxLength(400),
          ),
      )
      .addSubcommand((c) => c.setName('etat').setDescription('Santé du bot'))
      .addSubcommand((c) =>
        c
          .setName('setup')
          .setDescription('Créer ou mettre à jour le serveur')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Aperçu ou application')
              .setRequired(true)
              .addChoices(
                { name: 'aperçu', value: 'preview' },
                { name: 'appliquer', value: 'apply' },
              ),
          )
          .addBooleanOption((o) =>
            o.setName('prune').setDescription('Supprimer ce qui n’est plus dans la configuration'),
          ),
      ),
    new SlashCommandBuilder()
      .setName('roles-sync')
      .setDescription('(Staff) Recalculer les rôles d’un joueur ou de tout le monde')
      .setDefaultMemberPermissions(staff)
      .addUserOption((o) => o.setName('joueur').setDescription('Un joueur (sinon tout le monde)')),
    new SlashCommandBuilder()
      .setName('bot-etat')
      .setDescription('(Staff) Santé du bot')
      .setDefaultMemberPermissions(staff),
  ].map((c) => c.toJSON());
}

export const STAFF_COMMANDS = new Set(['setup-serveur', 'pix-staff', 'roles-sync', 'bot-etat']);

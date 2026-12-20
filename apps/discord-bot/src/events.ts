import type { GameApi } from './api';
import type { AnnouncePayload } from './announce';
import type { BotReply } from './commands';

/**
 * Automatismes déclenchés par les webhooks du jeu (§25.3.4) : annonces des Hall of Fame dans
 * #drops et #hall-of-fame (avec un maximum par minute), saison, rappels de match, rôles mis à
 * jour (rang, compte principal, sanction), annonces du dashboard.
 */
export interface EventTarget {
  api: GameApi;
  publicUrl: string;
  post(channel: string, reply: BotReply): Promise<void>;
  syncRoles(discordId: string): Promise<boolean>;
  announce(a: AnnouncePayload): Promise<void>;
  log(text: string): Promise<void>;
  /** Retour du forum #bugs (D6) : tags du post et réponse dans le fil. */
  feedbackStatus?(
    threadId: string,
    tags: string[],
    message: string,
    channel?: string,
  ): Promise<void>;
  /** Fil des drops : types annoncés (`DROP_FEED`, défaut : tous). */
  dropKinds?: ReadonlySet<DropKind>;
  /** Message privé (dons reçus, 12/12). Faux si le joueur a fermé ses MP. */
  dm?(discordId: string, content: string, link?: { label: string; path: string }): Promise<boolean>;
}

export const DROP_KINDS = ['hof', 'final', 'fullart', 'set'] as const;
export type DropKind = (typeof DROP_KINDS)[number];

/** `DROP_FEED=hof,final` → types annoncés ; vide ou absent → tous. */
export function parseDropFeed(value: string | undefined): ReadonlySet<DropKind> {
  const list = (value ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x): x is DropKind => (DROP_KINDS as readonly string[]).includes(x));
  return new Set(list.length ? list : DROP_KINDS);
}

export interface GameEvent {
  id: number;
  event: string;
  createdAt: string;
  data: Record<string, unknown>;
}

/** Fil des drops : au plus `max` annonces par minute (le reste est laissé de côté). */
export class DropFeedLimiter {
  private sent: number[] = [];
  constructor(private readonly max: number) {}
  allow(now = Date.now()) {
    this.sent = this.sent.filter((t) => now - t < 60_000);
    if (this.sent.length >= this.max) return false;
    this.sent.push(now);
    return true;
  }
}

const url = (t: EventTarget, path: string) => `${t.publicUrl.replace(/\/$/, '')}${path}`;
const ts = (iso: unknown) =>
  typeof iso === 'string' ? `<t:${Math.floor(new Date(iso).getTime() / 1000)}:F>` : '—';

export async function handleEvent(
  t: EventTarget,
  e: GameEvent,
  feed: DropFeedLimiter,
): Promise<string> {
  const d = e.data;
  const wants = (k: DropKind) => !t.dropKinds || t.dropKinds.has(k);
  // Profil privé : le tirage est annoncé sans pseudo de jeu. Mention Discord si le joueur l'a
  // choisie (« Me mentionner sur Discord », 26/10), sinon seulement pour un profil public.
  const who = async (userId: number) => {
    const [profile, link] = await Promise.all([
      t.api.profile(userId).catch(() => null),
      t.api
        .discordOfUser(userId)
        .catch(
          () => ({ discordId: null, mention: false }) as { discordId: null; mention?: boolean },
        ),
    ]);
    const mention = link.discordId && (link.mention ?? !!profile?.public);
    if (profile?.public) {
      return mention ? `<@${link.discordId}> (${profile.username})` : `**${profile.username}**`;
    }
    return mention ? `<@${link.discordId}>` : 'Un joueur';
  };
  const withImage = async (reply: BotReply, copyId: unknown, name: string) => {
    if (typeof copyId === 'number') {
      try {
        reply.file = { name, data: await t.api.cardPng(copyId) };
      } catch {
        // Sans image : le lien suffit.
      }
    }
    return reply;
  };
  switch (e.event) {
    case 'card_drop': {
      const kind: DropKind = d.rarity === 'final' ? 'final' : 'fullart';
      if (!wants(kind)) return 'fil des drops : type coupé';
      if (!feed.allow()) return 'limite du fil des drops';
      const label =
        d.rarity === 'final' && d.finish === 'fullart'
          ? '**Boss final** en **Full art**'
          : d.rarity === 'final'
            ? '**Boss final**'
            : 'une carte **Full art**';
      const reply = await withImage(
        {
          content: `🔥 ${await who(Number(d.userId))} vient de tirer ${label} !`,
          buttons: [{ label: 'Voir la carte', url: url(t, `/carte/${Number(d.cardId)}`) }],
          ephemeral: false,
        },
        d.copyId,
        'drop.png',
      );
      await t.post('drops', reply);
      return 'annoncé';
    }
    case 'card_forged': {
      // Sortie de la forge (01/11) : mêmes règles que le fil des drops (type, débit).
      const kind: DropKind = d.rarity === 'hof' ? 'hof' : 'final';
      if (!wants(kind)) return 'fil des drops : type coupé';
      if (!feed.allow()) return 'limite du fil des drops';
      const label = d.rarity === 'hof' ? '**Hall of Fame**' : '**Boss final**';
      const reply = await withImage(
        {
          content: d.mystery
            ? `⚒️ ${await who(Number(d.userId))} a allumé la forge mystère : un ${label} en sort !`
            : `⚒️ ${await who(Number(d.userId))} vient de forger un ${label} !`,
          buttons: [{ label: 'Voir la carte', url: url(t, `/carte/${Number(d.cardId)}`) }],
          ephemeral: false,
        },
        d.copyId,
        'forge.png',
      );
      await t.post('drops', reply);
      if (d.rarity === 'hof') await t.post('hall-of-fame', reply);
      return 'annoncé';
    }
    case 'set_completed': {
      if (!wants('set')) return 'fil des drops : type coupé';
      if (!feed.allow()) return 'limite du fil des drops';
      await t.post('drops', {
        content: `📚 ${await who(Number(d.userId))} a terminé le set **${String(d.name)}** !`,
        buttons: [
          {
            label: 'Voir le set',
            url: url(
              t,
              `/sets/${encodeURIComponent(String(d.type))}/${encodeURIComponent(String(d.key))}`,
            ),
          },
        ],
        ephemeral: false,
      });
      return 'annoncé';
    }
    case 'season_countdown':
      await t.post('saison', {
        embed: {
          title: `⏳ Saison ${String(d.code)} « ${String(d.name)} » : J−${Number(d.daysLeft)}`,
          description: `Fin des packs de saison : ${ts(d.playEndsAt)}. Ouvre tes packs, avance le set et le passe.`,
          color: 0x4fe3d1,
        },
        buttons: [{ label: 'Page Saison', url: url(t, '/saison') }],
        ephemeral: false,
      });
      return 'annoncé';
    case 'card_drop_hof': {
      if (!wants('hof')) return 'fil des drops : type coupé';
      if (!feed.allow()) return 'limite du fil des drops';
      const reply: BotReply = {
        content: `🏆 ${await who(Number(d.userId))} vient de tirer un **Hall of Fame** !`,
        buttons: [{ label: 'Voir la carte', url: url(t, `/carte/${Number(d.cardId)}`) }],
        ephemeral: false,
      };
      await withImage(reply, d.copyId, 'hall-of-fame.png');
      await t.post('drops', reply);
      await t.post('hall-of-fame', reply);
      return 'annoncé';
    }
    case 'season_started':
      await t.post('saison', {
        embed: {
          title: `🎮 La saison ${String(d.code)} « ${String(d.name)} » commence !`,
          description: `Packs de saison, set à compléter, passe à monter.${d.playEndsAt ? ` Fin des packs : ${ts(d.playEndsAt)}.` : ''}`,
          color: 0x4fe3d1,
        },
        buttons: [{ label: 'Page Saison', url: url(t, '/saison') }],
        ephemeral: false,
      });
      return 'annoncé';
    case 'season_ending':
      await t.post('saison', {
        embed: {
          title: `⏳ Saison ${String(d.code)} : plus que quelques jours`,
          description: `Fin des packs de saison : ${ts(d.playEndsAt)}. Dernière ligne droite pour le set et le passe !`,
          color: 0xff8a3d,
        },
        buttons: [{ label: 'Page Saison', url: url(t, '/saison') }],
        ephemeral: false,
      });
      return 'annoncé';
    case 'match_soon':
      await t.post('événements', {
        embed: {
          title: `⚔️ ${String(d.teamA)} – ${String(d.teamB)} dans 30 minutes`,
          description: `${String(d.eventName)} · ${String(d.phase)} · ${ts(d.startsAt)}\nPronostics fermés au coup d’envoi.`,
          color: 0x3d8bff,
        },
        buttons: [{ label: 'Pronostiquer', url: url(t, `/evenements/${String(d.event)}`) }],
        ephemeral: false,
      });
      return 'annoncé';
    case 'rank_changed': {
      const link = await t.api.discordOfUser(Number(d.userId));
      if (link.discordId) await t.syncRoles(link.discordId);
      return 'rôles';
    }
    case 'primary_changed':
      if (typeof d.discordId === 'string') await t.syncRoles(d.discordId);
      return 'rôles';
    case 'sanction_applied':
      if (typeof d.discordId === 'string') await t.syncRoles(d.discordId);
      await t.log(
        `🚫 sanction ${d.lifted ? 'levée' : 'appliquée'} : comptes ${JSON.stringify(d.userIds)}${d.discordId ? ` (Discord ${String(d.discordId)})` : ''}`,
      );
      return 'rôles';
    case 'gift_received': {
      // Don reçu (12/12) : MP au receveur s'il a lié son compte Discord. Jamais de pseudo d'un
      // donneur au profil privé : le pseudo vient de l'API, qui ne l'envoie que pour un joueur.
      if (!t.dm) return 'ignoré';
      const link = await t.api.discordOfUser(Number(d.userId)).catch(() => null);
      if (!link?.discordId) return 'sans Discord';
      const n = Number(d.cards ?? 1);
      const cartes = n > 1 ? `${n} cartes` : 'une carte';
      const text = d.team
        ? `🎁 L’équipe Pixpedia t’offre ${cartes}${typeof d.reason === 'string' ? ` : ${d.reason}` : ''}.`
        : `🎁 ${String(d.from)} t’a offert ${cartes} !`;
      const ok = await t.dm(link.discordId, text, { label: 'Voir mes dons', path: '/echanges' });
      return ok ? 'MP envoyé' : 'MP refusé';
    }
    case 'pack_notice': {
      // Alerte de packs (20/12) : rappels activés par le joueur. En retard de 2 h, elle est périmée.
      if (!t.dm || typeof d.discordId !== 'string') return 'ignoré';
      if (Date.now() - new Date(e.createdAt).getTime() > 2 * 3_600_000) return 'périmé';
      const ok = await t.dm(d.discordId, `📦 **${String(d.title)}**\n${String(d.body)}`, {
        label: 'Ouvrir mes packs',
        path: String(d.path),
      });
      return ok ? 'MP envoyé' : 'MP refusé';
    }
    case 'feedback_status':
      if (!t.feedbackStatus || typeof d.threadId !== 'string') return 'ignoré';
      await t.feedbackStatus(
        d.threadId,
        Array.isArray(d.tags) ? d.tags.map(String) : [],
        String(d.message ?? ''),
        typeof d.channel === 'string' ? d.channel : undefined,
      );
      return 'statut du retour';
    case 'announcement':
      // Annonce du dashboard (25/10) : rendu complet, test dans #staff-annonces-test.
      if (d.channel === 'annonces' || d.channel === 'staff-annonces-test' || d.test) {
        await t.announce({
          title: String(d.title),
          body: String(d.body),
          by: String(d.by ?? 'Pixpedia'),
          channel: String(d.channel ?? 'annonces'),
          imageUrl: typeof d.imageUrl === 'string' ? d.imageUrl : null,
          button:
            d.button && typeof d.button === 'object'
              ? (d.button as { label: string; url: string })
              : null,
          mention: d.mention === true,
          everyone: d.everyone === true,
          test: d.test === true,
        });
        return d.test ? 'test annoncé' : 'annoncé';
      }
      // Annonce d'un événement (planificateur) : dans son salon, sinon #annonces.
      if (typeof d.channel === 'string') {
        await t.post(d.channel, {
          embed: { title: String(d.title), description: String(d.body), color: 0x3d8bff },
          ephemeral: false,
        });
        return 'annoncé';
      }
      await t.announce({
        title: String(d.title),
        body: String(d.body),
        by: String(d.by ?? 'Pixpedia'),
        channel: 'annonces',
      });
      return 'annoncé';
    default:
      return 'ignoré';
  }
}

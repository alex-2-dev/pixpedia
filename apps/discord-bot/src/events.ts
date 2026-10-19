import type { GameApi } from './api';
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
  announce(title: string, body: string, by: string): Promise<void>;
  log(text: string): Promise<void>;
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
  switch (e.event) {
    case 'card_drop_hof': {
      if (!feed.allow()) return 'limite du fil des drops';
      const userId = Number(d.userId);
      const [profile, link] = await Promise.all([
        t.api.profile(userId).catch(() => null),
        t.api.discordOfUser(userId).catch(() => ({ discordId: null })),
      ]);
      // Profil privé : le tirage est annoncé sans nom.
      const who = profile?.public
        ? link.discordId
          ? `<@${link.discordId}> (${profile.username})`
          : `**${profile.username}**`
        : 'Un joueur';
      const reply: BotReply = {
        content: `🏆 ${who} vient de tirer un **Hall of Fame** !`,
        buttons: [{ label: 'Voir la carte', url: url(t, `/carte/${Number(d.cardId)}`) }],
        ephemeral: false,
      };
      if (typeof d.copyId === 'number') {
        try {
          reply.file = { name: 'hall-of-fame.png', data: await t.api.cardPng(d.copyId) };
        } catch {
          // Sans image : le lien suffit.
        }
      }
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
    case 'announcement':
      await t.announce(String(d.title), String(d.body), String(d.by ?? 'Pixpedia'));
      return 'annoncé';
    default:
      return 'ignoré';
  }
}

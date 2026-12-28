import { botControl, type BotControlConfig } from './bot-control';

const MINUTE = 60_000;
/** Un membre le reste en général : 10 min. « Pas membre » ou panne : relu après 1 min. */
const TTL_MEMBER = 10 * MINUTE;
const TTL_OTHER = MINUTE;
/** Au-delà, l'accueil n'attend pas le bot. */
const TIMEOUT_MS = 1500;
const MAX_ENTRIES = 5000;

/**
 * Présence sur le serveur Discord, demandée au bot (`GET /control/member/:id`) et gardée en
 * mémoire : jamais un appel à Discord par chargement de page. `null` = on ne sait pas (bot absent,
 * lent ou en erreur) ; la fonction ne lève jamais.
 */
export function createGuildMembership(bot: BotControlConfig, now: () => Date) {
  const cache = new Map<string, { value: Promise<boolean | null>; until: number }>();
  return (discordId: string): Promise<boolean | null> => {
    const t = now().getTime();
    const hit = cache.get(discordId);
    if (hit && hit.until > t) return hit.value;
    if (cache.size >= MAX_ENTRIES) cache.clear();
    const entry = {
      until: t + TTL_OTHER,
      value: botControl<{ member: boolean }>(
        bot,
        'GET',
        `/member/${discordId}`,
        undefined,
        TIMEOUT_MS,
      ).then(
        (r) => {
          if (typeof r.member !== 'boolean') return null;
          if (r.member) entry.until = t + TTL_MEMBER;
          return r.member;
        },
        () => null,
      ),
    };
    cache.set(discordId, entry);
    return entry.value;
  };
}

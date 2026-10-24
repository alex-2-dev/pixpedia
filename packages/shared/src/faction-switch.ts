/**
 * Changement de camp dans une saison à factions (retours de test C1) : une fois par saison
 * (`factions.switch.perSeason`), jamais pendant les `lockDays` derniers jours des packs. Les
 * points déjà apportés restent à l'ancien camp ; le changement vaut pour tout le groupe de
 * comptes liés (faction commune, §25.3.1).
 */
export type FactionSwitchRefusal =
  'faction_not_chosen' | 'faction_same' | 'faction_switch_used' | 'faction_switch_closed';

export function factionSwitchRefusal(o: {
  current: string | null;
  target: string;
  /** Changements déjà faits par le groupe cette saison. */
  switches: number;
  perSeason: number;
  lockDays: number;
  playEndsAt: Date | null;
  now: Date;
}): FactionSwitchRefusal | null {
  if (!o.current) return 'faction_not_chosen';
  if (o.current === o.target) return 'faction_same';
  if (o.switches >= o.perSeason) return 'faction_switch_used';
  if (o.playEndsAt && o.playEndsAt.getTime() - o.now.getTime() < o.lockDays * 86_400_000) {
    return 'faction_switch_closed';
  }
  return null;
}

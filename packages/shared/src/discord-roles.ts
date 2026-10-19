/**
 * Rôles Discord automatiques (§25.3.3), calculés sur le **compte principal** du groupe. Le bot
 * les applique ; les noms affichés et les couleurs sont dans la configuration du serveur
 * (partie C). Clés stables : `verified`, `tester_s0`, `pioneer_s1`, `duel_<rang>`, `top100`,
 * `hof_1` / `hof_10` / `hof_50`, `clan_leader`, `faction_<slug>`.
 */
export interface DiscordRoleInput {
  /** Compte lié et non banni : « Joueur vérifié ». */
  linked: boolean;
  banned: boolean;
  /** Codes des saisons où le compte est participant (numéro de participant). */
  seasons: readonly string[];
  /** Rang de duel de la saison (`bronze`…`legend`), `null` sans partie classée. */
  duelRank: string | null;
  /** Dans le top 100 du classement de la dernière saison terminée ou en cours. */
  top100: boolean;
  /** Cartes Hall of Fame différentes dans le classeur. */
  hofCards: number;
  clanLeader: boolean;
  faction: string | null;
}

export const HOF_COLLECTOR_STEPS = [1, 10, 50] as const;

export function discordRoles(i: DiscordRoleInput): string[] {
  if (!i.linked || i.banned) return [];
  const roles = ['verified'];
  if (i.seasons.includes('S0')) roles.push('tester_s0');
  if (i.seasons.includes('S1')) roles.push('pioneer_s1');
  if (i.duelRank) roles.push(`duel_${i.duelRank}`);
  if (i.top100) roles.push('top100');
  // Un seul palier de collectionneur : le plus haut atteint.
  const step = [...HOF_COLLECTOR_STEPS].reverse().find((s) => i.hofCards >= s);
  if (step) roles.push(`hof_${step}`);
  if (i.clanLeader) roles.push('clan_leader');
  if (i.faction) roles.push(`faction_${i.faction}`);
  return roles;
}

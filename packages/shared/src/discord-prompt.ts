/** Situation du joueur avec le Discord officiel. `inGuild` : `null` si on ne peut pas savoir. */
export interface DiscordStatus {
  linked: boolean;
  inGuild: boolean | null;
}

/** Message de l'accueil : rien, rejoindre le serveur, associer son compte, ou le message complet. */
export type DiscordPrompt = 'none' | 'join' | 'link' | 'default';

export function discordPrompt({ linked, inGuild }: DiscordStatus): DiscordPrompt {
  // Bot injoignable, ou aucun compte associé pour le vérifier : le message complet.
  if (inGuild === null) return 'default';
  if (linked) return inGuild ? 'none' : 'join';
  return inGuild ? 'link' : 'default';
}

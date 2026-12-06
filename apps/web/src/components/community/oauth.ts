import { useEffect, useState } from 'react';
import { DISCORD_INVITE } from '@pixpedia/shared';
import { api, type OAuthProviders } from '../../api';

export const PROVIDER_LABEL = { discord: 'Discord', twitch: 'Twitch' } as const;

/** Départ vers Discord ou Twitch : une vraie navigation (le fournisseur revient sur le jeu). */
export const oauthStartUrl = (provider: string, mode: 'link' | 'login') =>
  `${import.meta.env.BASE_URL}api/auth/oauth/${provider}/start?mode=${mode}`;

/**
 * Fournisseurs branchés et invitation Discord. Lot Communauté coupé : aucun bouton de
 * connexion, mais le lien vers le serveur officiel reste (06/12).
 */
export function useOAuthProviders(): OAuthProviders {
  const [data, setData] = useState<OAuthProviders>({
    providers: [],
    discordInvite: DISCORD_INVITE,
  });
  useEffect(() => {
    // Lot coupé (404) ou réseau : aucun bouton de connexion.
    api<OAuthProviders>('/auth/oauth/providers').then(setData, () => undefined);
  }, []);
  return data;
}

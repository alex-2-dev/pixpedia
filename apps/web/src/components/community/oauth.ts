import { useEffect, useState } from 'react';
import { api, type OAuthProviders } from '../../api';

export const PROVIDER_LABEL = { discord: 'Discord', twitch: 'Twitch' } as const;

/** Départ vers Discord ou Twitch : une vraie navigation (le fournisseur revient sur le jeu). */
export const oauthStartUrl = (provider: string, mode: 'link' | 'login') =>
  `${import.meta.env.BASE_URL}api/auth/oauth/${provider}/start?mode=${mode}`;

/** Fournisseurs branchés et invitation Discord ; rien si le lot Communauté est coupé. */
export function useOAuthProviders(): OAuthProviders {
  const [data, setData] = useState<OAuthProviders>({ providers: [], discordInvite: null });
  useEffect(() => {
    // Lot coupé (404) ou réseau : aucun bouton, aucun lien.
    api<OAuthProviders>('/auth/oauth/providers').then(setData, () => undefined);
  }, []);
  return data;
}

import { useState } from 'react';
import type { AdRewardKind } from '@pixpedia/shared';
import { RewardedAdButton, useRewardedStatus } from './RewardedAdButton';
import { useAds } from './AdsProvider';

/**
 * Accueil : offres de pub récompensée, en tuiles posées dans la même rangée que l'achat d'un
 * pack classique en éclats (`.pack-offers`), pour comparer d'un coup d'œil. Pas de sollicitation
 * inutile : le pack seulement stock vide (le serveur garde sa règle, 3 par jour), le double de la
 * connexion seulement s'il sert encore aujourd'hui. Une tuile réclamée reste affichée, le temps
 * de lire la confirmation.
 */
export function RewardedOffers({
  packsAvailable,
  onReward,
}: {
  packsAvailable: number;
  onReward?: () => void;
}) {
  const { config } = useAds();
  const { status, error, reload } = useRewardedStatus();
  const [claimed, setClaimed] = useState<AdRewardKind[]>([]);
  if (!status) {
    // Aperçu admin seulement : dire pourquoi les offres manquent, sans rien montrer aux joueurs.
    if (!config?.preview || !config.rewarded || config.adsFree || !error) return null;
    return (
      <div className="pack-offer" role="alert">
        <p className="px-label pack-offer__label">Avec une pub</p>
        <p className="pack-offer__text muted small">Offres indisponibles : {error}</p>
      </div>
    );
  }
  const login = status.login_double;
  const showPack =
    claimed.includes('pack') ||
    (packsAvailable === 0 && status.pack.left > 0 && status.pack.useful);
  const showLogin = claimed.includes('login_double') || (login.left > 0 && login.useful);
  const done = (reward: { kind: AdRewardKind }) => {
    setClaimed((list) => [...list, reward.kind]);
    void reload();
    onReward?.();
  };
  return (
    <>
      {showPack && (
        <RewardedAdButton tile="Avec une pub" onReward={done}>
          {claimed.includes('pack') ? (
            'Ton pack classique a bien été ajouté au stock.'
          ) : (
            <>
              <strong>+1 pack classique</strong>
              <span className="muted small"> · encore {status.pack.left} aujourd’hui</span>
            </>
          )}
        </RewardedAdButton>
      )}
      {showLogin && (
        <RewardedAdButton kind="login_double" tile="Éclats avec une pub" onReward={done}>
          {claimed.includes('login_double') ? (
            'Tes éclats de connexion ont bien été doublés.'
          ) : (
            <>
              <strong>+{login.shards} éclats</strong>
              <span className="muted small"> · le double de ta connexion du jour</span>
            </>
          )}
        </RewardedAdButton>
      )}
    </>
  );
}

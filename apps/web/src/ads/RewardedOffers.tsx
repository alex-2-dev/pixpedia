import { useState } from 'react';
import { RewardedAdButton, useRewardedStatus } from './RewardedAdButton';

/**
 * Accueil : pubs récompensées du jour (27/11). Le pack reste affiché (le serveur dit quand le
 * plafond est atteint) ; le double de la connexion seulement s'il sert encore aujourd'hui.
 */
export function RewardedOffers({ onReward }: { onReward?: () => void }) {
  const { status, reload } = useRewardedStatus();
  // Gardé à l'écran après la récompense, le temps de lire « Éclats doublés ».
  const [loginShown, setLoginShown] = useState(false);
  if (!status) return null;
  const done = () => {
    void reload();
    onReward?.();
  };
  const login = status.login_double;
  return (
    <>
      <RewardedAdButton onReward={done}>
        Regarde une courte pub et gagne <strong>1 pack classique</strong>
        {status.pack.left > 0
          ? ` (encore ${status.pack.left} aujourd’hui).`
          : ' (plus de pub pour aujourd’hui).'}
      </RewardedAdButton>
      {(loginShown || (login.left > 0 && login.useful)) && (
        <RewardedAdButton
          kind="login_double"
          onReward={() => {
            setLoginShown(true);
            done();
          }}
        >
          Double tes éclats de connexion du jour : <strong>+{login.shards} ◆</strong> avec une pub.
        </RewardedAdButton>
      )}
    </>
  );
}

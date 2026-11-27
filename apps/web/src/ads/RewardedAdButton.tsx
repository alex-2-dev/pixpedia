import { useState } from 'react';
import { api, errorMessage } from '../api';
import { useAds } from './AdsProvider';

type GptEvent = { slot?: unknown; makeRewardedVisible?: () => void };

/**
 * Pub récompensée (chantier C1.4, `FEATURE_REWARDED_ADS`) : « regarde une pub, gagne 1 pack
 * classique ». Le serveur délivre un jeton avant la pub et ne verse le pack qu'à la récompense
 * de Google (`rewardedSlotGranted`), au plus 2 par jour pour le groupe de comptes liés. Le
 * bouton n'existe qu'après le consentement (GPT chargé).
 */
export function RewardedAdButton({ onReward }: { onReward?: (packsAvailable: number) => void }) {
  const { config, ready } = useAds();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!config?.rewarded || !ready || config.adsFree) return null;

  const watch = async () => {
    setBusy(true);
    setMessage(null);
    let start: { token: string; left: number; minSeconds: number };
    try {
      start = await api('/ads/reward/start', { method: 'POST' });
    } catch (err) {
      setMessage(errorMessage(err));
      setBusy(false);
      return;
    }
    const startedAt = Date.now();
    const gt = window.googletag!;
    gt.cmd.push(() => {
      const slot = gt.defineOutOfPageSlot(config.units.rewarded, gt.enums.OutOfPageFormat.REWARDED);
      if (!slot) {
        setMessage('Pas de pub disponible sur cet appareil pour le moment.');
        setBusy(false);
        return;
      }
      slot.addService(gt.pubads());
      let granted = false;
      const pubads = gt.pubads();
      const off = () => {
        pubads.removeEventListener?.('rewardedSlotReady', ready);
        pubads.removeEventListener?.('rewardedSlotGranted', grantedCb);
        pubads.removeEventListener?.('rewardedSlotClosed', closed);
        gt.destroySlots([slot]);
      };
      const ready = (e: unknown) => {
        const ev = e as GptEvent;
        if (ev.slot === slot) ev.makeRewardedVisible?.();
      };
      const grantedCb = (e: unknown) => {
        if ((e as GptEvent).slot !== slot) return;
        granted = true;
        // Le serveur refuse avant le délai minimal : on attend s'il le faut.
        const wait = Math.max(0, start.minSeconds * 1000 - (Date.now() - startedAt)) + 300;
        setTimeout(() => {
          api<{ packsAvailable: number }>('/ads/reward/claim', {
            method: 'POST',
            body: { token: start.token },
          }).then(
            (r) => {
              setMessage('+1 pack classique ajouté à ton stock. Merci !');
              onReward?.(r.packsAvailable);
            },
            (err) => setMessage(errorMessage(err)),
          );
        }, wait);
      };
      const closed = (e: unknown) => {
        if ((e as GptEvent).slot !== slot) return;
        if (!granted) setMessage('Pub fermée avant la fin : pas de pack cette fois.');
        setBusy(false);
        off();
      };
      pubads.addEventListener('rewardedSlotReady', ready);
      pubads.addEventListener('rewardedSlotGranted', grantedCb);
      pubads.addEventListener('rewardedSlotClosed', closed);
      gt.display(slot);
    });
  };

  return (
    <div className="panel rewarded-ad" data-testid="rewarded-ad">
      <p>
        Regarde une courte pub et gagne <strong>1 pack classique</strong> (2 par jour au plus).
      </p>
      <button type="button" className="btn" disabled={busy} onClick={() => void watch()}>
        {busy ? 'Pub en cours…' : 'Regarder une pub'}
      </button>
      {message && (
        <p className="muted small" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

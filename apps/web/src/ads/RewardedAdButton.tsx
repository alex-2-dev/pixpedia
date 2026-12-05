import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { AdRewardKind } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { useAds } from './AdsProvider';

export type RewardedStatus = Record<
  AdRewardKind,
  { left: number; useful: boolean; shards?: number }
>;

/** Ce qu'il reste à gagner en pub aujourd'hui, par type. */
export function useRewardedStatus() {
  const { config, ready } = useAds();
  const on = !!config?.rewarded && (ready || config.preview === true) && !config.adsFree;
  const [status, setStatus] = useState<RewardedStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!on) return Promise.resolve();
    return api<RewardedStatus>('/ads/reward/status').then(
      (nextStatus) => {
        setStatus(nextStatus);
        setError(null);
      },
      (err) => {
        setStatus(null);
        setError(errorMessage(err));
      },
    );
  }, [on]);
  useEffect(() => void load(), [load]);
  return { status: on ? status : null, error: on ? error : null, reload: load };
}

type ClaimResult = { kind: AdRewardKind; packsAvailable?: number; shards?: number };

type GptEvent = { slot?: unknown; makeRewardedVisible?: () => void };

const DONE: Record<AdRewardKind, string> = {
  pack: '+1 pack classique ajouté à ton stock. Merci !',
  mission_reroll: 'Relance gagnée : choisis la mission à remplacer.',
  login_double: 'Éclats de connexion doublés. Merci !',
};

/**
 * Pub récompensée (chantier C1.4, `FEATURE_REWARDED_ADS`) : +1 pack classique, une relance de
 * mission, ou le double des éclats de connexion. Le serveur délivre un jeton avant la pub et ne
 * verse qu'à la récompense de Google (`rewardedSlotGranted`), dans le plafond du jour du groupe de
 * comptes liés. En aperçu admin, l'offre reste visible si GPT ne charge pas, mais désactivée.
 */
export function RewardedAdButton({
  kind = 'pack',
  children,
  button = 'Regarder une pub',
  compact = false,
  tile,
  onReward,
}: {
  kind?: AdRewardKind;
  children?: ReactNode;
  button?: string;
  compact?: boolean;
  /** Tuile de l'accueil, à côté de l'achat en éclats : petit titre au-dessus du texte. */
  tile?: ReactNode;
  onReward?: (r: ClaimResult) => void;
}) {
  const { config, ready } = useAds();
  const [busy, setBusy] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!config?.rewarded || (!ready && !config.preview) || config.adsFree) return null;
  const gptUnavailable = config.preview && !ready;

  const watch = async () => {
    setBusy(true);
    setMessage(null);
    let start: { token: string; left: number; minSeconds: number };
    try {
      start = await api('/ads/reward/start', { method: 'POST', body: { kind } });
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
        if (granted) return;
        granted = true;
        // Le serveur refuse avant le délai minimal : on attend s'il le faut.
        const wait = Math.max(0, start.minSeconds * 1000 - (Date.now() - startedAt)) + 300;
        window.setTimeout(() => {
          void api<ClaimResult>('/ads/reward/claim', {
            method: 'POST',
            body: { token: start.token },
          })
            .then(
              (r) => {
                setMessage(DONE[kind]);
                setClaimed(true);
                onReward?.(r);
              },
              (err) => setMessage(errorMessage(err)),
            )
            .finally(() => setBusy(false));
        }, wait);
      };
      const closed = (e: unknown) => {
        if ((e as GptEvent).slot !== slot) return;
        if (!granted) {
          setMessage('Pub fermée avant la fin : pas de récompense cette fois.');
          setBusy(false);
        }
        off();
      };
      pubads.addEventListener('rewardedSlotReady', ready);
      pubads.addEventListener('rewardedSlotGranted', grantedCb);
      pubads.addEventListener('rewardedSlotClosed', closed);
      gt.display(slot);
    });
  };

  return (
    <div
      className={
        tile
          ? 'pack-offer rewarded-ad'
          : compact
            ? 'rewarded-ad rewarded-ad--compact'
            : 'panel rewarded-ad'
      }
      data-testid={`rewarded-ad${kind === 'pack' ? '' : `-${kind}`}`}
    >
      {tile && <p className="px-label pack-offer__label">{tile}</p>}
      {children && <p className={tile ? 'pack-offer__text' : undefined}>{children}</p>}
      <button
        type="button"
        className={compact ? 'btn btn-small' : tile ? 'btn btn-ghost' : 'btn'}
        disabled={busy || claimed || gptUnavailable}
        onClick={() => void watch()}
      >
        {claimed
          ? 'Récompense reçue'
          : busy
            ? 'Pub en cours…'
            : gptUnavailable
              ? 'Pub de test indisponible'
              : button}
      </button>
      {gptUnavailable && (
        <p className="muted small" role="status">
          Google Ads ne s’est pas chargé. Autorise les publicités pour ce site (ou désactive ton
          bloqueur), puis actualise la page.
        </p>
      )}
      {message && (
        <p className="muted small" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

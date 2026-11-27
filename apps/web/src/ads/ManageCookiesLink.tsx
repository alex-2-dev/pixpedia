import { useAds } from './AdsProvider';

declare global {
  interface Window {
    googlefc?: {
      callbackQueue: { push: (cb: Record<string, () => void>) => void };
      showRevocationMessage?: () => void;
    };
  }
}

/**
 * Pied de page : « Gérer mes cookies » rouvre le choix de la CMP Google (retrait du
 * consentement aussi simple que le don). Seulement quand la CMP est chargée.
 */
export function ManageCookiesLink() {
  const { config } = useAds();
  if (!config?.enabled || config.cmp !== 'google') return null;
  const open = () => {
    window.googlefc = window.googlefc ?? ({ callbackQueue: [] } as unknown as Window['googlefc']);
    window.googlefc!.callbackQueue.push({
      CONSENT_DATA_READY: () => window.googlefc!.showRevocationMessage?.(),
    });
  };
  return (
    <>
      {' · '}
      <button type="button" className="btn-link" onClick={open} data-testid="manage-cookies">
        Gérer mes cookies
      </button>
    </>
  );
}

import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { useFeature } from '../flags';
import { enablePush, pushEnabled, pushSupport } from '../push';

const KEY = 'pixpedia:push-later';
const later = () => {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
};

/**
 * Accueil : activer les notifications de cet appareil en un appui (comme le rappel de
 * fournier-pointage). Disparaît une fois activé, refusé ou remis à plus tard ; reste dans les
 * Paramètres.
 */
export function PushPrompt() {
  const on = useFeature('FEATURE_PACK_ALERTS');
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [hidden, setHidden] = useState(later);
  const support = pushSupport();
  useEffect(() => {
    if (!on || hidden || support === 'none') return;
    if (support === 'ok' && Notification.permission === 'denied') return;
    let alive = true;
    void Promise.all([api<{ publicKey: string | null }>('/me/push'), pushEnabled()]).then(
      ([view, enabled]) => alive && !enabled && setPublicKey(view.publicKey),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [on, hidden, support]);
  if (hidden || !publicKey) return null;

  const activate = async () => {
    setPending(true);
    try {
      if ((await enablePush(publicKey)) === 'on') setHidden(true);
      else setMessage('Notifications refusées : autorise-les dans les réglages de ton navigateur.');
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* stockage indisponible : la carte reviendra */
    }
    setHidden(true);
  };
  return (
    <div className="panel push-prompt" data-testid="push-prompt">
      <div>
        <strong>Être prévenu quand un pack t’attend</strong>
        <p className="muted small">
          {support === 'ios-install'
            ? 'Sur iPhone : touche Partager, puis « Sur l’écran d’accueil ». Ouvre ensuite Pixpedia depuis cette icône pour activer les notifications.'
            : 'Stock plein, pack de saison, VIP ou événement. 3 notifications par jour au plus.'}
        </p>
        {message && (
          <p className="error" role="alert">
            {message}
          </p>
        )}
      </div>
      <div className="push-prompt-actions">
        {support === 'ok' && (
          <button
            type="button"
            className="btn btn-small"
            disabled={pending}
            onClick={() => void activate()}
          >
            Activer
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-small" onClick={dismiss}>
          Plus tard
        </button>
      </div>
    </div>
  );
}

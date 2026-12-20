import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useFeature } from '../flags';
import { disablePush, enablePush, pushEnabled, pushSupport, testPush } from '../push';

/** Paramètres, « Notifications » : cet appareil (téléphone ou ordinateur) et Discord. */
export function PackAlertSettings() {
  const on = useFeature('FEATURE_PACK_ALERTS');
  const [view, setView] = useState<{ publicKey: string | null; discord: boolean | null } | null>(
    null,
  );
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  useEffect(() => {
    if (!on) return;
    api<{ publicKey: string | null; discord: boolean | null }>('/me/push').then(setView, () =>
      setView(null),
    );
    void pushEnabled().then(setEnabled, () => setEnabled(false));
  }, [on]);
  if (!on || !view) return null;
  const support = pushSupport();

  const run = async (action: () => Promise<{ text: string; error?: boolean } | null>) => {
    setPending(true);
    setMessage(null);
    try {
      setMessage(await action());
    } catch (err) {
      setMessage({ text: errorMessage(err), error: true });
    } finally {
      setPending(false);
    }
  };
  const toggle = (next: boolean) =>
    run(async () => {
      if (!next) {
        await disablePush();
        setEnabled(false);
        return null;
      }
      if ((await enablePush(view.publicKey!)) === 'denied') {
        return {
          text: 'Ton navigateur bloque les notifications de Pixpedia. Autorise-les dans ses réglages, puis réessaie.',
          error: true,
        };
      }
      setEnabled(true);
      return { text: 'C’est activé sur cet appareil.' };
    });

  return (
    <section className="panel form" data-testid="pack-alerts">
      <h2>Notifications</h2>
      <p className="muted small">
        Stock plein, pack de saison, pack VIP ou pack d’événement : on te prévient quand un pack
        t’attend. 3 messages par jour au plus, jamais entre 22 h et 9 h.
      </p>
      {view.publicKey && support === 'ok' && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={enabled}
              disabled={pending}
              onChange={(e) => void toggle(e.target.checked)}
              data-testid="push-toggle"
            />
            Notifications sur cet appareil
          </label>
          {enabled && (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={pending}
              onClick={() =>
                void run(async () => {
                  await testPush();
                  return { text: 'Notification d’essai envoyée.' };
                })
              }
            >
              Envoyer un essai
            </button>
          )}
        </>
      )}
      {view.publicKey && support === 'ios-install' && (
        <p className="small" data-testid="push-ios">
          Sur iPhone et iPad : dans Safari, touche Partager, puis « Sur l’écran d’accueil ». Ouvre
          ensuite Pixpedia depuis cette icône et reviens ici pour activer les notifications.
        </p>
      )}
      {view.publicKey && support === 'none' && (
        <p className="small">Ce navigateur ne permet pas les notifications.</p>
      )}
      <p className="small">
        Discord :{' '}
        {view.discord === null
          ? 'pas de compte lié.'
          : view.discord
            ? 'messages privés activés.'
            : 'messages privés coupés.'}{' '}
        <Link to="/moi/comptes-lies">Changer</Link>
      </p>
      {message && (
        <p className={message.error ? 'error' : 'small'} role={message.error ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
    </section>
  );
}

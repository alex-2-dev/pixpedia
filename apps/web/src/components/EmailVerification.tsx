import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useFeature } from '../flags';
import { useSession } from '../session';

/** Encart « Confirme ton adresse email », avec renvoi du lien (3 par heure). */
export function EmailVerificationBanner() {
  const { me } = useSession();
  const enabled = useFeature('FEATURE_EMAIL_VERIFICATION');
  const [state, setState] = useState<'idle' | 'pending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (!enabled || !me || me.emailVerified) return null;

  const resend = async () => {
    setState('pending');
    setError(null);
    try {
      await api('/me/email-verification', { method: 'POST' });
      setState('sent');
    } catch (err) {
      setError(errorMessage(err));
      setState('idle');
    }
  };

  return (
    <aside className="panel email-banner" role="status" data-testid="email-banner">
      <p>
        <strong>Confirme ton adresse email</strong> : clique sur le lien qu’on t’a envoyé. Elle sert
        à récupérer ton compte et compte pour le classement des saisons.
      </p>
      {state === 'sent' ? (
        <p className="px-label">Nouveau lien envoyé. Pense à regarder dans les indésirables.</p>
      ) : (
        <button
          type="button"
          className="btn btn-ghost btn-small"
          disabled={state === 'pending'}
          onClick={() => void resend()}
        >
          Renvoyer le lien
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </aside>
  );
}

/** Page du lien reçu par email : `/verifier-email?jeton=…`, connecté ou non. */
export function VerifyEmail() {
  const [params] = useSearchParams();
  const { me, refresh } = useSession();
  const token = params.get('jeton') ?? '';
  const [state, setState] = useState<'pending' | 'ok' | 'error'>(token ? 'pending' : 'error');
  const started = useRef(false);

  useEffect(() => {
    // Une seule tentative : en mode strict, React monte l'effet deux fois en dev.
    if (!token || started.current) return;
    started.current = true;
    api('/auth/verify-email', { method: 'POST', body: { token } }).then(
      () => {
        setState('ok');
        void refresh();
      },
      () => setState('error'),
    );
  }, [token, refresh]);

  return (
    <section className="panel form" aria-live="polite">
      <h1>Adresse email</h1>
      {state === 'pending' && <p className="muted">Vérification…</p>}
      {state === 'ok' && (
        <>
          <p data-testid="email-verified">C’est confirmé, merci !</p>
          <Link to="/" className="btn">
            {me ? 'Retour au jeu' : 'Se connecter'}
          </Link>
        </>
      )}
      {state === 'error' && (
        <>
          <p className="error">
            Ce lien n’est plus valable : il a déjà servi, il a expiré (48 heures) ou l’adresse du
            compte a changé.
          </p>
          <p className="muted">
            {me
              ? 'Tu peux en demander un nouveau depuis l’accueil.'
              : 'Connecte-toi pour en demander un nouveau.'}
          </p>
          <Link to={me ? '/' : '/connexion'} className="btn">
            {me ? 'Retour à l’accueil' : 'Se connecter'}
          </Link>
        </>
      )}
    </section>
  );
}

import { EmailVerificationBanner } from '../components/EmailVerification';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useSession } from '../session';

/** Suppression du compte (RGPD) : définitive, mot de passe et confirmation demandés. */
function DeleteAccount() {
  const { setMe } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = password.length > 0 && confirm.trim().toUpperCase() === 'SUPPRIMER';

  const remove = async () => {
    setPending(true);
    setError(null);
    try {
      await api('/me', { method: 'DELETE', body: { password } });
      setMe(null);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <section className="panel form danger-zone">
      <h2>Supprimer mon compte</h2>
      <p className="muted small">
        Ton compte, ta collection, tes éclats et tes avis sont effacés définitivement. Rien ne
        pourra être récupéré.
      </p>
      {!open ? (
        <button type="button" className="btn btn-danger" onClick={() => setOpen(true)}>
          Supprimer mon compte
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void remove();
          }}
          className="form"
        >
          <label>
            Mot de passe
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label>
            Écris SUPPRIMER pour confirmer
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="pack-buttons">
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Annuler
            </button>
            <button type="submit" className="btn btn-danger" disabled={!ready || pending}>
              Supprimer définitivement
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Réglages du profil, enregistrés côté serveur. */
export function Settings() {
  const { me, setMe } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (!me) return null;

  const toggle = async (patch: { reducedMotion?: boolean; autoRecycleStarter?: boolean }) => {
    setPending(true);
    setError(null);
    try {
      await api('/me/settings', { method: 'PATCH', body: patch });
      setMe({ ...me, ...patch });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <EmailVerificationBanner />
      <section className="panel form">
        <h1>Réglages</h1>
        <label className="check">
          <input
            type="checkbox"
            checked={me.reducedMotion}
            disabled={pending}
            onChange={(e) => void toggle({ reducedMotion: e.target.checked })}
            data-testid="setting-reduced"
          />
          Animations réduites
        </label>
        <p className="muted small">
          Pas de secousse, de flash ni de rotation : les révélations et les drops passent par un
          simple fondu. Activé automatiquement si ton appareil demande moins d’animations.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={me.autoRecycleStarter}
            disabled={pending}
            onChange={(e) => void toggle({ autoRecycleStarter: e.target.checked })}
            data-testid="setting-auto-recycle"
          />
          Recycler automatiquement les doublons Starter
        </label>
        <p className="muted small">
          À l’ouverture des packs, chaque Starter déjà possédé part directement en éclats (1 éclat).
          Un exemplaire est toujours gardé. Désactivé par défaut.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
      <DeleteAccount />
    </>
  );
}

import { useState } from 'react';
import { api, errorMessage } from '../api';
import { useSession } from '../session';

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
  );
}

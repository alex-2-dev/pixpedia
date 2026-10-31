import { useEffect, useState } from 'react';
import { api, errorMessage, type Onboarding } from '../../api';
import { ConfirmDialog } from '../ConfirmDialog';

/**
 * Franchise favorite dans l'édition du profil (retours du 31/10) : ses cartes tombent deux fois
 * plus dans le pack classique, badge « Fan de … » ; libre la 1re semaine, puis une fois par
 * saison (confirmation avant de changer).
 */
export function FavoritePicker() {
  const [data, setData] = useState<Onboarding | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    api<Onboarding>('/onboarding').then(setData, () => setData(null));
  }, []);
  if (!data?.franchises.length) return null;
  const current = data.franchises.find((f) => f.slug === data.favorite);
  const chosen = data.franchises.find((f) => f.slug === pick);

  const save = async () => {
    if (!pick) return;
    setBusy(true);
    try {
      await api('/me/favorite-franchise', { method: 'PUT', body: { slug: pick } });
      setData(await api<Onboarding>('/onboarding'));
      setMessage('Franchise favorite changée.');
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setBusy(false);
      setPick(null);
    }
  };

  return (
    <div className="panel profile-edit-block" data-testid="favorite-picker">
      <h2 className="px-label profile-section">Franchise favorite</h2>
      <p className="muted small">
        Ses cartes tombent <strong>deux fois plus</strong> dans le pack classique (les taux de
        rareté ne changent pas), et ton profil affiche « Fan de {current?.label ?? '…'} ».{' '}
        {data.firstWeek
          ? 'Change autant que tu veux pendant ta première semaine.'
          : 'Un changement par saison.'}
      </p>
      <div className="segmented favorite-picker" role="radiogroup" aria-label="Franchise favorite">
        {data.franchises.map((f) => (
          <button
            key={f.slug}
            type="button"
            role="radio"
            aria-checked={data.favorite === f.slug}
            aria-pressed={data.favorite === f.slug}
            disabled={busy || (!data.canChange && data.favorite !== f.slug)}
            onClick={() => data.favorite !== f.slug && setPick(f.slug)}
            data-testid={`favorite-${f.slug}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {!data.canChange && (
        <p className="muted small">Déjà changée cette saison : rendez-vous à la prochaine.</p>
      )}
      {message && (
        <p className="small" role="status">
          {message}
        </p>
      )}
      {chosen && (
        <ConfirmDialog
          title={`Passer à ${chosen.label} ?`}
          confirmLabel="Changer"
          pending={busy}
          onConfirm={() => void save()}
          onCancel={() => setPick(null)}
        >
          <p>
            {data.firstWeek
              ? 'Tu es dans ta première semaine : tu pourras encore changer.'
              : 'Tu ne pourras plus changer avant la prochaine saison.'}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

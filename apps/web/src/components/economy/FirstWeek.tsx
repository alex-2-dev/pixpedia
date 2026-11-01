import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type Onboarding } from '../../api';
import { useFeature } from '../../flags';

/**
 * Première semaine (spec §26.10) : choix de la franchise favorite (le 1er pack en contient un
 * jeu), puis son set épinglé à l'accueil, et le cadeau de la 1re semaine en attente.
 */
export function FirstWeek() {
  const boost = useFeature('FEATURE_FAVORITE_BOOST');
  const [data, setData] = useState<Onboarding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  useEffect(() => {
    api<Onboarding>('/onboarding').then(setData, () => setData(null));
  }, []);
  if (!data) return null;

  const choose = async (slug: string) => {
    setSaving(slug);
    try {
      await api('/me/favorite-franchise', { method: 'PUT', body: { slug } });
      setData({ ...data, favorite: slug });
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  const favorite = data.franchises.find((f) => f.slug === data.favorite);
  const gift = data.pendingRewards.find((r) => r.kind === 'season_packs');

  if (data.firstWeek && !favorite) {
    return (
      <section
        className="panel first-week"
        aria-labelledby="fw-title"
        data-testid="franchise-picker"
      >
        <p className="px-label">Bienvenue</p>
        <h2 id="fw-title">Choisis ta franchise favorite</h2>
        <p className="muted small">
          {boost
            ? 'Ton premier pack contiendra un de ses jeux, et ses cartes tomberont ensuite deux fois plus. Tu pourras changer une fois par saison depuis ton profil.'
            : 'Ton premier pack contiendra un de ses jeux.'}
        </p>
        {error && <p className="error">{error}</p>}
        <ul className="franchise-grid">
          {data.franchises.map((f) => (
            <li key={f.slug}>
              <button
                type="button"
                className="franchise"
                disabled={saving !== null}
                aria-busy={saving === f.slug}
                onClick={() => void choose(f.slug)}
              >
                {f.coverUrl ? (
                  <img src={f.coverUrl} alt="" loading="lazy" />
                ) : (
                  <span className="franchise__blank" />
                )}
                <span className="px-label">{f.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  if (!data.firstWeek && !gift) return null;
  return (
    <section className="panel first-week" data-testid="first-week">
      {data.firstWeek && favorite && (
        <p>
          <span className="px-label">Ta franchise · {favorite.label}</span>{' '}
          <Link to={`/sets/franchise/${favorite.slug}`}>Voir ton set</Link>
        </p>
      )}
      {data.firstWeek && (
        <p className="muted small">
          Jour {data.day + 1} sur 7 · éclats de connexion doublés et une mission découverte par
          jour. Le 7e jour, 2 packs de saison bonus t’attendent.
        </p>
      )}
      {gift && (
        <p className="small">
          Cadeau de ta première semaine : <strong>{gift.amount} packs de saison</strong>, versés à
          l’ouverture des saisons.
        </p>
      )}
    </section>
  );
}

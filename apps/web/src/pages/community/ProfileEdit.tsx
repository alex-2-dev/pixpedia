import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AVATAR_COLORS, SHOWCASE_SIZE } from '@pixpedia/shared';
import { api, errorMessage, type CollectionPage, type MyProfile, type OwnedCard } from '../../api';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { Avatar, AVATAR_LABELS } from '../../components/community/Avatar';
import { SearchField } from '../../components/ListControls';
import { useSession } from '../../session';

const PRIVACY = [
  ['public', 'Public', 'Tout le monde voit ta vitrine et tes statistiques.'],
  ['friends', 'Amis', 'Seuls tes amis voient ta vitrine ; les autres, ton pseudo et ton avatar.'],
  ['private', 'Privé', 'Personne ne voit ta vitrine ni tes statistiques.'],
] as const;

type Pick = { copyId: number; card: OwnedCard };

/**
 * Éditeur du profil public (lot 5) : avatar et couleur, titre, confidentialité, activité masquée
 * et vitrine de six cartes prises dans le classeur. Aucun champ de texte libre.
 */
export function ProfileEdit() {
  const { me } = useSession();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<OwnedCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<MyProfile>('/me/profile').then(
      (p) => {
        setProfile(p);
        setPicks(p.showcase.map((c) => ({ copyId: c.copyId, card: c as unknown as OwnedCard })));
      },
      (err) => setError(errorMessage(err)),
    );
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    const q = new URLSearchParams({ view: 'full', sort: 'rarity', pageSize: '24' });
    if (search) q.set('search', search);
    api<CollectionPage>(`/collection?${q}`, { signal: ctrl.signal }).then(
      (r) => setResults(r.cards),
      () => {},
    );
    return () => ctrl.abort();
  }, [search]);

  if (error && !profile) return <p className="error">{error}</p>;
  if (!profile) return <p className="muted">Chargement…</p>;

  const set = (patch: Partial<MyProfile>) => {
    setProfile({ ...profile, ...patch });
    setSaved(false);
  };
  const toggle = (card: OwnedCard) => {
    setSaved(false);
    setPicks((list) =>
      list.some((p) => p.copyId === card.copyId)
        ? list.filter((p) => p.copyId !== card.copyId)
        : list.length < SHOWCASE_SIZE
          ? [...list, { copyId: card.copyId, card }]
          : list,
    );
  };
  const save = async () => {
    setPending(true);
    setError(null);
    try {
      const p = await api<MyProfile>('/me/profile', {
        method: 'PUT',
        body: {
          avatar: profile.avatar,
          avatarColor: profile.avatarColor,
          titleRef: profile.titleRef,
          privacy: profile.privacy,
          hideActivity: profile.hideActivity,
          showcase: picks.map((p) => p.copyId),
        },
      });
      setProfile(p);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="profile-edit" data-testid="profile-edit-page">
      <header className="collection-head">
        <h1>Mon profil public</h1>
        {me && (
          <Link to={`/joueur/${me.username}`} className="btn btn-ghost btn-small">
            Voir mon profil
          </Link>
        )}
      </header>

      <div className="panel profile-edit-block">
        <h2 className="px-label profile-section">Avatar</h2>
        <div className="profile-preview">
          <Avatar avatar={profile.avatar} color={profile.avatarColor} size={72} />
          <div className="avatar-colors" role="radiogroup" aria-label="Couleur">
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={profile.avatarColor === c}
                aria-label={`Couleur ${c}`}
                className="avatar-color"
                style={{ background: c }}
                onClick={() => set({ avatarColor: c })}
              />
            ))}
          </div>
        </div>
        <div className="avatar-grid" role="radiogroup" aria-label="Avatar">
          {profile.options.avatars.map((a) => (
            <button
              key={a.ref}
              type="button"
              role="radio"
              aria-checked={profile.avatar === a.ref}
              className="avatar-choice"
              title={AVATAR_LABELS[a.ref] ?? a.label}
              onClick={() => set({ avatar: a.ref })}
              data-testid={`avatar-${a.ref}`}
            >
              <Avatar
                avatar={a.ref}
                color={profile.avatarColor}
                size={40}
                label={AVATAR_LABELS[a.ref] ?? a.label}
              />
            </button>
          ))}
        </div>
      </div>

      <div className="panel profile-edit-block">
        <label className="field">
          <span className="px-label profile-section">Titre</span>
          <select
            value={profile.titleRef ?? ''}
            onChange={(e) => set({ titleRef: e.target.value || null })}
            data-testid="profile-title"
          >
            <option value="">{profile.options.titles[0]?.label} (par défaut)</option>
            {profile.options.titles.slice(1).map((t) => (
              <option key={t.ref} value={t.ref}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">
          D’autres titres se gagnent en jouant : collection, Hall of Fame, sets complets, duels,
          passe de saison.
        </p>
      </div>

      <div className="panel profile-edit-block">
        <h2 className="px-label profile-section">Qui voit mon profil</h2>
        <div className="segmented" role="radiogroup" aria-label="Confidentialité">
          {PRIVACY.map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={profile.privacy === v}
              aria-pressed={profile.privacy === v}
              onClick={() => set({ privacy: v })}
              data-testid={`privacy-${v}`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="muted small">{PRIVACY.find(([v]) => v === profile.privacy)?.[2]}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={profile.hideActivity}
            onChange={(e) => set({ hideActivity: e.target.checked })}
          />
          Masquer mes tirages du fil d’activité
        </label>
      </div>

      <div className="panel profile-edit-block">
        <h2 className="px-label profile-section">
          Vitrine · {picks.length}/{SHOWCASE_SIZE}
        </h2>
        <ol className="showcase-picks" data-testid="showcase-picks">
          {Array.from({ length: SHOWCASE_SIZE }, (_, i) => {
            const p = picks[i];
            return (
              <li key={p ? p.copyId : `vide-${i}`} className={p ? '' : 'is-empty'}>
                {p ? (
                  <div className="showcase-pick" title={`Retirer ${p.card.name}`}>
                    <Card data={toCardData(p.card)} width={72} onActivate={() => toggle(p.card)} />
                  </div>
                ) : (
                  <span className="px-label muted">{i + 1}</span>
                )}
              </li>
            );
          })}
        </ol>
        <SearchField value={search} onChange={setSearch} label="Chercher dans mon classeur" />
        <ul className="showcase-results" data-testid="showcase-results">
          {results.map((c) => {
            const chosen = picks.some((p) => p.copyId === c.copyId);
            return (
              <li key={c.copyId}>
                <div
                  className="showcase-result"
                  aria-pressed={chosen}
                  data-full={!chosen && picks.length >= SHOWCASE_SIZE ? '' : undefined}
                >
                  <Card data={toCardData(c)} width={88} onActivate={() => toggle(c)} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {error && <p className="error">{error}</p>}
      <div className="profile-save">
        <button
          type="button"
          className="btn"
          disabled={pending}
          onClick={() => void save()}
          data-testid="profile-save"
        >
          Enregistrer
        </button>
        {saved && <span className="px-label success">Profil enregistré</span>}
      </div>
    </section>
  );
}

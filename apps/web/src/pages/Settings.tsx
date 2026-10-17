import { PROVIDER_LABEL, oauthStartUrl } from '../components/community/oauth';
import { EmailVerificationBanner } from '../components/EmailVerification';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useFeature } from '../flags';
import { ApiError, api, errorMessage, type AccountLink } from '../api';
import { useSession } from '../session';
import { applyUiTheme, effectiveTheme, type ThemesView } from '../uiTheme';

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

/**
 * Comptes Discord et Twitch liés (lot 5) : connexion par ce compte et mention dans les annonces
 * Hall of Fame du Discord. Le retour du fournisseur arrive ici avec `?liaison=…`.
 */
function LinkedAccounts() {
  const [links, setLinks] = useState<AccountLink[] | null>(null);
  const [params, setParams] = useSearchParams();
  const result = params.get('liaison');
  const load = useCallback(() => {
    api<{ links: AccountLink[] }>('/me/links').then(
      (r) => setLinks(r.links),
      () => setLinks([]),
    );
  }, []);
  useEffect(load, [load]);
  if (!links?.length) return null;
  const unlink = (p: string) =>
    api(`/me/links/${p}`, { method: 'DELETE' }).then(() => {
      setParams({}, { replace: true });
      load();
    });
  return (
    <section className="panel form" data-testid="linked-accounts">
      <h2>Comptes liés</h2>
      <p className="muted small">
        Facultatif : te connecter avec Discord ou Twitch, et être mentionné sur le Discord quand tu
        tires un Hall of Fame. Seuls ton identifiant et ton pseudo sont gardés.
      </p>
      {result &&
        (result in PROVIDER_LABEL ? (
          <p className="success">
            Compte {PROVIDER_LABEL[result as keyof typeof PROVIDER_LABEL]} lié.
          </p>
        ) : (
          <p className="error">{errorMessage(new ApiError(400, result))}</p>
        ))}
      <ul className="friend-list">
        {links.map((l) => (
          <li key={l.provider}>
            <span>
              <strong>{PROVIDER_LABEL[l.provider]}</strong>
              {l.username && <span className="muted"> · {l.username}</span>}
            </span>
            {l.username ? (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void unlink(l.provider)}
              >
                Délier
              </button>
            ) : (
              l.available && (
                <a className="btn btn-small" href={oauthStartUrl(l.provider, 'link')}>
                  Lier mon compte
                </a>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Réglages du profil, enregistrés côté serveur. */
export function Settings() {
  const { me, setMe } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const community = useFeature('FEATURE_COMMUNITY');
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
      {community && (
        <section className="panel form" data-testid="settings-profile">
          <h2>Profil public</h2>
          <p className="muted small">
            Avatar, titre, vitrine de six cartes et qui peut voir ta collection.
          </p>
          <div className="profile-save">
            <Link to="/profil" className="btn btn-small">
              Modifier mon profil
            </Link>
            <Link to={`/joueur/${me.username}`} className="btn btn-ghost btn-small">
              Voir mon profil
            </Link>
          </div>
        </section>
      )}
      {community && <LinkedAccounts />}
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
        <ThemePicker />
      </section>
      <DeleteAccount />
    </>
  );
}

/**
 * Apparence (§26.3 ter) : thème de la saison en cours (par défaut), thème Pixpedia d'origine, ou
 * un thème gardé d'une saison passée. Les thèmes non gagnés restent visibles, verrouillés.
 */
function ThemePicker() {
  const [view, setView] = useState<ThemesView | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api<ThemesView>('/themes').then(setView, () => setView(null));
  }, []);
  if (!view || !view.themes.length) return null;
  const choose = async (theme: string) => {
    const next = { ...view, preference: theme };
    setView(next);
    const slug = effectiveTheme(next);
    applyUiTheme(slug, next.themes.find((t) => t.slug === slug)?.vars ?? {});
    setSaving(true);
    try {
      await api('/me/preferences', { method: 'PATCH', body: { theme } });
    } finally {
      setSaving(false);
    }
  };
  const options = [
    { value: 'auto', label: 'Thème de la saison en cours', disabled: false },
    { value: 'pixpedia', label: 'Pixpedia (d’origine)', disabled: false },
    ...view.themes.map((t) => ({
      value: t.slug,
      label:
        t.unlocked || t.current
          ? `${t.name}${t.seasonCode ? ` · ${t.seasonCode}` : ''}`
          : `${t.name} · réservé aux participants`,
      disabled: !t.unlocked && !t.current,
    })),
  ];
  return (
    <fieldset className="theme-picker" data-testid="theme-picker" disabled={saving}>
      <legend>Apparence</legend>
      {options.map((o) => (
        <label key={o.value} className={`check${o.disabled ? ' is-locked' : ''}`}>
          <input
            type="radio"
            name="ui-theme"
            value={o.value}
            checked={view.preference === o.value}
            disabled={o.disabled}
            onChange={() => void choose(o.value)}
          />
          {o.label}
        </label>
      ))}
      <p className="muted small">
        Les cartes ne changent jamais d’apparence. Le thème d’une saison reste à ceux qui y ont
        participé (20 packs de saison et le palier 5 du passe).
      </p>
    </fieldset>
  );
}

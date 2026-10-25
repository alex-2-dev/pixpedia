import { deviceFingerprint } from '../device';
import { useFeature } from '../flags';
import { PROVIDER_LABEL, oauthStartUrl, useOAuthProviders } from '../components/community/oauth';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, errorMessage } from '../api';
import { useSession } from '../session';

const COUNTRIES: [string, string][] = [
  ['FR', 'France'],
  ['BE', 'Belgique'],
  ['CH', 'Suisse'],
  ['LU', 'Luxembourg'],
  ['MC', 'Monaco'],
  ['CA', 'Canada'],
  ['DE', 'Allemagne'],
  ['ES', 'Espagne'],
  ['IT', 'Italie'],
  ['PT', 'Portugal'],
  ['GB', 'Royaume-Uni'],
  ['US', 'États-Unis'],
  ['MA', 'Maroc'],
  ['DZ', 'Algérie'],
  ['TN', 'Tunisie'],
  ['SN', 'Sénégal'],
  ['CI', 'Côte d’Ivoire'],
];

function useSubmit(action: () => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return { error, pending, submit };
}

export function Login() {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { providers } = useOAuthProviders();
  const [params] = useSearchParams();
  const oauthError = params.get('oauth');
  const { error, pending, submit } = useSubmit(async () => {
    await api('/auth/login', {
      method: 'POST',
      body: { email, password, device: await deviceFingerprint() },
    });
    await refresh();
    navigate('/');
  });
  return (
    <form className="panel form" onSubmit={submit}>
      <h1>Connexion</h1>
      <label>
        Email
        <input
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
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
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={pending}>
        {pending ? 'Connexion…' : 'Se connecter'}
      </button>
      {providers.length > 0 && (
        <div className="oauth-login" data-testid="oauth-login">
          <span className="px-label muted">ou, si tu as lié ton compte</span>
          {providers.map((p) => (
            <a
              key={p}
              href={oauthStartUrl(p, 'login')}
              className={`btn btn-ghost oauth-btn oauth-btn--${p}`}
            >
              Se connecter avec {PROVIDER_LABEL[p]}
            </a>
          ))}
        </div>
      )}
      {oauthError && (
        <p className="error" role="alert" data-testid="oauth-error">
          {errorMessage(new ApiError(400, oauthError))}
        </p>
      )}
      <p className="muted small">
        Pas encore de compte ? <Link to="/inscription">Créer un compte</Link>
      </p>
    </form>
  );
}

/** Bêta fermée sans code : inscription sur la liste d'attente (email seulement). */
function Waitlist() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const { error, pending, submit } = useSubmit(async () => {
    await api('/beta/waitlist', { method: 'POST', body: { email } });
    setDone(true);
  });
  if (done)
    return (
      <p className="panel success" role="status" data-testid="waitlist-done">
        C’est noté : on t’écrit dès qu’une place se libère.
      </p>
    );
  return (
    <form className="panel form" onSubmit={submit} data-testid="waitlist">
      <h2>Pas encore de code ?</h2>
      <p className="muted small">
        Laisse ton email : on t’envoie un code d’invitation dès qu’une place se libère.
      </p>
      <label>
        Email
        <input
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-ghost" disabled={pending}>
        M’inscrire sur la liste d’attente
      </button>
    </form>
  );
}

export function Register() {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Bêta fermée : un code d'invitation est demandé ; un lien `?invitation=CODE` le pré-remplit.
  const [inviteOnly, setInviteOnly] = useState(false);
  const referral = useFeature('FEATURE_REFERRAL') || !!params.get('parrain');
  useEffect(() => {
    api<{ inviteOnly: boolean }>('/auth/config').then(
      (r) => setInviteOnly(r.inviteOnly),
      () => undefined,
    );
  }, []);
  const [form, setForm] = useState({
    username: '',
    email: '',
    password: '',
    countryCode: 'FR',
    ageConfirmed: false,
    termsAccepted: false,
    inviteCode: params.get('invitation') ?? '',
    // Lien de parrainage `?parrain=CODE` (lot 8).
    referralCode: params.get('parrain') ?? '',
  });
  const set = (k: keyof typeof form) => (e: { target: HTMLInputElement | HTMLSelectElement }) =>
    setForm((f) => ({
      ...f,
      [k]:
        e.target instanceof HTMLInputElement && e.target.type === 'checkbox'
          ? e.target.checked
          : e.target.value,
    }));
  const { error, pending, submit } = useSubmit(async () => {
    const { inviteCode, referralCode, ...rest } = form;
    await api('/auth/register', {
      method: 'POST',
      body: {
        ...rest,
        inviteCode: inviteCode.trim() || undefined,
        referralCode: referralCode.trim() || undefined,
        device: await deviceFingerprint(),
      },
    });
    // Pix (25/10) : présentation vue, premiers pas guidés (pack, classeur, saison).
    await api('/me/preferences', {
      method: 'PATCH',
      body: { pix: { introSeen: true, guide: 0 } },
    }).catch(() => undefined);
    await refresh();
    navigate('/');
  });
  return (
    <>
      <form className="panel form" onSubmit={submit}>
        <h1>Créer un compte</h1>
        {inviteOnly && (
          <label>
            Code d’invitation <span className="muted small">(bêta fermée)</span>
            <input
              required
              autoComplete="off"
              placeholder="PIX-XXXX-XXXX"
              value={form.inviteCode}
              onChange={set('inviteCode')}
            />
          </label>
        )}
        {referral && (
          <label>
            Code de parrainage <span className="muted small">(facultatif)</span>
            <input
              autoComplete="off"
              maxLength={12}
              value={form.referralCode}
              onChange={set('referralCode')}
              data-testid="register-referral"
            />
          </label>
        )}
        <label>
          Pseudo
          <input
            autoComplete="username"
            required
            minLength={3}
            maxLength={20}
            pattern="[A-Za-z0-9_\-]{3,20}"
            title="3 à 20 caractères : lettres, chiffres, _ et -"
            value={form.username}
            onChange={set('username')}
          />
        </label>
        <label>
          Email
          <input
            type="email"
            autoComplete="email"
            required
            value={form.email}
            onChange={set('email')}
          />
        </label>
        <label>
          Mot de passe <span className="muted small">(10 caractères minimum)</span>
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            value={form.password}
            onChange={set('password')}
          />
        </label>
        <label>
          Pays
          <select value={form.countryCode} onChange={set('countryCode')}>
            {COUNTRIES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            required
            checked={form.ageConfirmed}
            onChange={set('ageConfirmed')}
          />
          J’ai 15 ans ou plus
        </label>
        <label className="check">
          <input
            type="checkbox"
            required
            checked={form.termsAccepted}
            onChange={set('termsAccepted')}
          />
          <span>
            J’accepte les{' '}
            <Link to="/cgu" target="_blank">
              conditions d’utilisation
            </Link>{' '}
            et la{' '}
            <Link to="/confidentialite" target="_blank">
              politique de confidentialité
            </Link>
          </span>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn" disabled={pending}>
          {pending ? 'Création…' : 'Créer mon compte'}
        </button>
        <p className="muted small">
          Déjà un compte ? <Link to="/connexion">Se connecter</Link>
        </p>
      </form>
      {inviteOnly && !params.get('invitation') && <Waitlist />}
    </>
  );
}

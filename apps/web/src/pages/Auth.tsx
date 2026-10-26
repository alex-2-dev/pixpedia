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
      <Link to="/mot-de-passe-oublie" className="small forgot-link" data-testid="forgot-password">
        Mot de passe oublié ?
      </Link>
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

/** Mot de passe oublié (26/10) : l'email reçoit un lien d'une heure (même message dans tous les cas). */
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { error, pending, submit } = useSubmit(async () => {
    await api('/auth/password-reset', { method: 'POST', body: { email } });
    setSent(true);
  });
  if (sent) {
    return (
      <section className="panel form" data-testid="forgot-sent">
        <h1>Vérifie tes emails</h1>
        <p>
          Si un compte existe avec <strong>{email}</strong>, un lien pour choisir un nouveau mot de
          passe vient de partir. Il est valable 1 heure (pense à regarder dans les indésirables).
        </p>
        <Link to="/connexion" className="btn btn-ghost">
          Retour à la connexion
        </Link>
      </section>
    );
  }
  return (
    <form className="panel form" onSubmit={submit} data-testid="forgot-form">
      <h1>Mot de passe oublié</h1>
      <p className="muted">
        Donne l’email de ton compte : on t’envoie un lien pour en choisir un nouveau.
      </p>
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
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={pending}>
        {pending ? 'Envoi…' : 'Recevoir le lien'}
      </button>
      <p className="muted small">
        🔒 Pixpedia ne te demandera jamais ton mot de passe, ni par email ni par message privé.
      </p>
      <Link to="/connexion" className="small">
        Retour à la connexion
      </Link>
    </form>
  );
}

/** Lien reçu par email : nouveau mot de passe (2 fois), puis connexion. */
export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('jeton') ?? '';
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [done, setDone] = useState(false);
  const { error, pending, submit } = useSubmit(async () => {
    if (password !== again) throw new ApiError(400, 'password_mismatch');
    await api('/auth/password-reset/confirm', { method: 'POST', body: { token, password } });
    setDone(true);
  });
  if (done) {
    return (
      <section className="panel form" data-testid="reset-done">
        <h1>Mot de passe changé</h1>
        <p>C’est fait ! Pour ta sécurité, tes autres appareils ont été déconnectés.</p>
        <Link to="/connexion" className="btn">
          Me connecter
        </Link>
      </section>
    );
  }
  return (
    <form className="panel form" onSubmit={submit} data-testid="reset-form">
      <h1>Nouveau mot de passe</h1>
      <label>
        Nouveau mot de passe (10 caractères au moins)
        <input
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label>
        Encore une fois
        <input
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={pending || !token}>
        {pending ? 'Enregistrement…' : 'Changer mon mot de passe'}
      </button>
      {!token && <p className="error">Ce lien est incomplet : rouvre-le depuis l’email.</p>}
    </form>
  );
}

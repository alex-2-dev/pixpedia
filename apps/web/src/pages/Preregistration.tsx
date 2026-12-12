import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';

interface PreregStats {
  count: number;
  tiers: {
    count: number;
    reward: 'badge' | 'pack' | 'cardBack';
    label: string;
    reached: boolean;
  }[];
}

/** Compteur public et paliers communautaires. */
function Counter() {
  const [stats, setStats] = useState<PreregStats | null>(null);
  useEffect(() => {
    api<PreregStats>('/preregistration/stats').then(setStats, () => undefined);
  }, []);
  if (!stats) return null;
  const next = stats.tiers.find((t) => !t.reached);
  return (
    <div className="panel prereg-counter" data-testid="prereg-counter">
      <p className="prereg-count">
        <strong>{stats.count.toLocaleString('fr-FR')}</strong> pré-inscrit
        {stats.count > 1 ? 's' : ''}
      </p>
      <ol className="prereg-tiers">
        {stats.tiers.map((t) => (
          <li key={t.count} className={t.reached ? 'is-reached' : undefined}>
            <span className="px-label">{t.count.toLocaleString('fr-FR')}</span> {t.label}
            {t.reached ? ' · débloqué' : ''}
          </li>
        ))}
      </ol>
      {next && (
        <div
          className="mission__bar"
          role="progressbar"
          aria-label="Vers le prochain palier"
          aria-valuemin={0}
          aria-valuemax={next.count}
          aria-valuenow={stats.count}
        >
          <span style={{ width: `${Math.min(100, (stats.count / next.count) * 100)}%` }} />
        </div>
      )}
      <p className="muted small">
        Les récompenses débloquées sont données à ton compte à sa création (même email ou même
        Discord). Elles sont liées à ton compte et purement cosmétiques, sauf le pack bonus.
      </p>
    </div>
  );
}

/**
 * Pré-inscription (retours D1) : email, pseudo réservé, consentement ; email de confirmation
 * (double opt-in), Discord en option après confirmation.
 */
export function Preregistration({ embedded = false }: { embedded?: boolean } = {}) {
  const [params] = useSearchParams();
  const [form, setForm] = useState({ email: '', username: '', consent: false });
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const discord = params.get('discord');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      await api('/preregistration', {
        method: 'POST',
        body: {
          email: form.email,
          username: form.username,
          consent: form.consent,
          source: params.get('src') ?? undefined,
          referralCode: params.get('parrain') ?? undefined,
        },
      });
      setDone(true);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="prereg" data-testid="prereg">
      {embedded ? <h2>Pré-inscription</h2> : <h1>Pré-inscription</h1>}
      <p>
        Réserve ton pseudo et sois prévenu dès l’ouverture de Pixpedia, le jeu de cartes où chaque
        carte est un vrai jeu vidéo.
      </p>
      {discord === 'ok' && (
        <p className="panel success" role="status">
          Discord lié à ta pré-inscription.
        </p>
      )}
      <Counter />
      {done ? (
        <p className="panel success" role="status" data-testid="prereg-done">
          Presque fini : ouvre l’email qu’on vient de t’envoyer pour confirmer ta pré-inscription.
        </p>
      ) : (
        <form className="panel form" onSubmit={(e) => void submit(e)}>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </label>
          <label>
            Pseudo souhaité{' '}
            <span className="muted small">(réservé jusqu’à 7 jours après l’ouverture)</span>
            <input
              required
              minLength={3}
              maxLength={20}
              pattern="[A-Za-z0-9_\-]{3,20}"
              title="3 à 20 caractères : lettres, chiffres, _ et -"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              required
              checked={form.consent}
              onChange={(e) => setForm({ ...form, consent: e.target.checked })}
            />
            <span>
              J’accepte que Pixpedia garde mon email pour m’envoyer mon invitation au lancement.
              Désinscription en un clic à tout moment ; effacement 6 mois après l’ouverture si je ne
              crée pas de compte (<Link to="/confidentialite">confidentialité</Link>).
            </span>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn" disabled={pending}>
            Me pré-inscrire
          </button>
        </form>
      )}
    </section>
  );
}

/** Lien de l'email : confirmation, puis Discord en option. */
export function PreregistrationConfirm() {
  const [params] = useSearchParams();
  const token = params.get('jeton') ?? '';
  const [state, setState] = useState<{ username: string } | { error: string } | null>(null);
  useEffect(() => {
    if (!token) return;
    api<{ username: string }>('/preregistration/confirm', { method: 'POST', body: { token } }).then(
      setState,
      (err) => setState({ error: errorMessage(err) }),
    );
  }, [token]);
  if (!token) return <p className="error">Lien incomplet.</p>;
  if (!state) return <p className="muted">Confirmation…</p>;
  if ('error' in state) return <p className="error">{state.error}</p>;
  return (
    <section className="prereg" data-testid="prereg-confirmed">
      <h1>C’est confirmé</h1>
      <p className="panel success">
        Le pseudo <strong>{state.username}</strong> t’est réservé. On t’écrit dès l’ouverture.
      </p>
      <p className="muted">
        En option : lie ton Discord pour recevoir aussi tes récompenses si tu t’inscris avec lui.
      </p>
      <a
        className="btn btn-ghost"
        href={`${import.meta.env.BASE_URL}api/auth/oauth/discord/start?mode=prereg&jeton=${encodeURIComponent(token)}`}
      >
        Lier mon Discord
      </a>
      <Counter />
    </section>
  );
}

// Une seule requête par lien, même si l'écran se monte deux fois (le 2e appel ne trouverait plus rien).
const unsubscribing = new Map<string, Promise<boolean>>();
const unsubscribeOnce = (token: string) => {
  let p = unsubscribing.get(token);
  if (!p) {
    p = api<{ deleted: boolean }>('/preregistration/unsubscribe', {
      method: 'POST',
      body: { token },
    }).then((r) => r.deleted);
    unsubscribing.set(token, p);
  }
  return p;
};

/** Désinscription en un clic (lien des emails). */
export function PreregistrationUnsubscribe() {
  const [params] = useSearchParams();
  const token = params.get('jeton') ?? '';
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    if (!token) return;
    unsubscribeOnce(token).then(setDone, () => setDone(false));
  }, [token]);
  if (done === null) return <p className="muted">Désinscription…</p>;
  return (
    <section className="prereg" data-testid="prereg-unsubscribed">
      <h1>Désinscription</h1>
      <p className="panel">
        {done
          ? 'C’est fait : ta pré-inscription et ton email sont effacés.'
          : 'Rien à effacer : ce lien a déjà servi ou n’est plus valable.'}
      </p>
    </section>
  );
}

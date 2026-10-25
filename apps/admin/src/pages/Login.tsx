import { useState, type FormEvent } from 'react';
import { Logo } from '@web/brand/Logo';
import { api, errorMessage } from '../api';
import { useSession } from '../session';

/**
 * Connexion au dashboard : email et mot de passe du compte de jeu (rôle staff), puis double
 * authentification. Première fois : enrôlement (QR code ou clé à recopier dans une application
 * d'authentification), puis 10 codes de secours montrés une seule fois.
 */
export function Login() {
  const { me, reload } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [enroll, setEnroll] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setPending(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const login = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api('/admin/auth/login', { method: 'POST', body: { email, password } });
      setPassword('');
      await reload();
    });
  };
  const startEnroll = () =>
    run(async () => {
      setEnroll(await api('/admin/auth/enroll/start', { method: 'POST' }));
    });
  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ recoveryCodes: string[] }>('/admin/auth/enroll/confirm', {
        method: 'POST',
        body: { code: code.trim() },
      });
      setCode('');
      setRecovery(r.recoveryCodes);
    });
  };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api('/admin/auth/verify', { method: 'POST', body: { code: code.trim() } });
      setCode('');
      await reload();
    });
  };

  if (recovery) {
    return (
      <section className="login panel" data-testid="admin-recovery">
        <h1>Codes de secours</h1>
        <p>
          Garde-les hors du téléphone (gestionnaire de mots de passe, papier). Chacun sert une seule
          fois si tu perds l’application d’authentification. Ils ne seront plus montrés.
        </p>
        <ol className="recovery-codes">
          {recovery.map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          ))}
        </ol>
        <button type="button" className="btn" onClick={() => void reload()}>
          C’est noté, entrer
        </button>
      </section>
    );
  }

  return (
    <section className="login panel" data-testid="admin-login">
      <h1 className="admin-brand">
        <Logo variant="icon" size={3} label="Pixpedia" />
        <span className="admin-tag">ADMIN</span>
      </h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!me && (
        <form className="form" onSubmit={login}>
          <label className="field">
            Email
            <input
              className="input"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="field">
            Mot de passe
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button type="submit" className="btn" disabled={pending}>
            Continuer
          </button>
          <p className="muted small">Réservé à l’équipe. Toute connexion est journalisée.</p>
        </form>
      )}
      {me && !me.verified && me.needsEnroll && !enroll && (
        <div className="form">
          <p>
            Double authentification obligatoire. Installe une application d’authentification (Aegis,
            2FAS, Google Authenticator, Bitwarden…), puis continue.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => void startEnroll()}
            disabled={pending}
          >
            Activer la double authentification
          </button>
        </div>
      )}
      {me && !me.verified && enroll && (
        <form className="form" onSubmit={confirm} data-testid="admin-enroll">
          <p>Scanne ce QR code, ou recopie la clé, puis saisis le code affiché.</p>
          {/* En image : le SVG n'entre jamais dans le DOM de la page. */}
          <img
            className="qr"
            alt="QR code de la double authentification"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(enroll.qrSvg)}`}
          />
          <p>
            Clé : <code data-testid="totp-secret">{enroll.secret}</code>
          </p>
          <CodeField code={code} setCode={setCode} />
          <button type="submit" className="btn" disabled={pending}>
            Confirmer
          </button>
        </form>
      )}
      {me && !me.verified && !me.needsEnroll && (
        <form className="form" onSubmit={verify}>
          <p>
            Bonjour <strong>{me.username}</strong>. Code de ton application d’authentification (ou
            un code de secours).
          </p>
          <CodeField code={code} setCode={setCode} recovery />
          <button type="submit" className="btn" disabled={pending}>
            Entrer
          </button>
        </form>
      )}
    </section>
  );
}

export function CodeField({
  code,
  setCode,
  recovery = false,
}: {
  code: string;
  setCode: (v: string) => void;
  recovery?: boolean;
}) {
  return (
    <label className="field">
      Code
      <input
        className="input code-input"
        inputMode={recovery ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        autoFocus
        required
        maxLength={recovery ? 20 : 6}
        pattern={recovery ? undefined : '\\d{6}'}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        data-testid="totp-code"
      />
    </label>
  );
}

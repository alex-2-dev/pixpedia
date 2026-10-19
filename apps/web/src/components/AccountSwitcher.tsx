import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useFeature } from '../flags';
import { useSession } from '../session';

export interface LinkedAccount {
  id: number;
  username: string;
  isPrimary: boolean;
  active: boolean;
  banned: boolean;
}

export interface MyAccounts {
  discord: {
    username: string;
    dmSeasonReminder: boolean;
    primaryChangesLeft: number | null;
  } | null;
  accounts: LinkedAccount[];
  twitch: { username: string } | null;
  max: number;
  rules: string[];
}

const SWITCHED_KEY = 'pixpedia-switched';

/**
 * Passe sur un autre compte du même groupe Discord (§25.3.1). Le serveur vérifie le groupe et
 * remplace la session ; la page est rechargée telle quelle, avec les données du nouveau compte.
 */
export async function switchAccount(account: Pick<LinkedAccount, 'id' | 'username'>) {
  await api('/me/switch', { method: 'POST', body: { userId: account.id } });
  try {
    sessionStorage.setItem(SWITCHED_KEY, account.username);
  } catch {
    // Stockage indisponible : pas de bandeau, le changement est fait quand même.
  }
  window.location.reload();
}

/**
 * Pseudo du menu : avec des comptes liés, il ouvre la liste du groupe (★ principal, compte
 * actif) ; sinon, c'est un simple lien vers le profil.
 */
export function AccountSwitcher() {
  const { me } = useSession();
  const enabled = useFeature('FEATURE_LINKED_ACCOUNTS');
  const [data, setData] = useState<MyAccounts | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!enabled || !me) return;
    api<MyAccounts>('/me/accounts').then(setData, () => setData(null));
  }, [enabled, me]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  if (!me) return null;
  if (!data || data.accounts.length < 2) {
    return (
      <Link to="/moi" className="username">
        {me.username}
      </Link>
    );
  }
  return (
    <div className="account-switch" ref={ref}>
      <button
        type="button"
        className="username account-switch-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="account-switch"
        onClick={() => setOpen((o) => !o)}
      >
        {me.username} ▾
      </button>
      {open && (
        <div className="account-switch-menu" role="menu">
          <p className="px-label muted">Mes comptes liés</p>
          {data.accounts.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitem"
              className={`account-switch-item${a.active ? ' is-active' : ''}`}
              disabled={a.active || a.banned}
              data-testid={`switch-${a.username}`}
              onClick={() => switchAccount(a).catch((e) => setError(errorMessage(e)))}
            >
              <span>
                {a.isPrimary && (
                  <span className="account-star" title="Compte principal">
                    ★{' '}
                  </span>
                )}
                {a.username}
              </span>
              {a.active && <span className="px-label muted">actif</span>}
            </button>
          ))}
          {error && <p className="error small">{error}</p>}
          <Link to="/moi" className="btn-link" onClick={() => setOpen(false)}>
            Mon profil
          </Link>
          <Link to="/moi/comptes-lies" className="btn-link" onClick={() => setOpen(false)}>
            Gérer mes comptes liés
          </Link>
        </div>
      )}
    </div>
  );
}

/** Petit bandeau « Compte actif : X » après un changement de compte (4 s). */
export function SwitchedBanner() {
  const [name, setName] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(SWITCHED_KEY);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!name) return;
    try {
      sessionStorage.removeItem(SWITCHED_KEY);
    } catch {
      // Rien à effacer.
    }
    const t = setTimeout(() => setName(null), 4000);
    return () => clearTimeout(t);
  }, [name]);
  if (!name) return null;
  return (
    <div className="switched-banner" role="status" data-testid="switched-banner">
      Compte actif : <strong>{name}</strong>
    </div>
  );
}

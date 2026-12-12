import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { ROLE_LABELS, type Permission } from '@pixpedia/shared';
import { api } from '../api';
import { useSession } from '../session';
import { GlobalSearch } from './GlobalSearch';
import { Logo } from '@web/brand/Logo';

export const NAV: { to: string; label: string; permission: Permission }[] = [
  { to: '/', label: 'Accueil', permission: 'stats.read' },
  { to: '/joueurs', label: 'Joueurs', permission: 'players.read' },
  { to: '/dons', label: 'Dons de cartes', permission: 'players.read' },
  { to: '/moderation', label: 'Modération', permission: 'moderation.read' },
  { to: '/catalogue', label: 'Catalogue', permission: 'catalogue.read' },
  { to: '/saisons', label: 'Saisons', permission: 'seasons.read' },
  { to: '/evenements', label: 'Événements', permission: 'events.read' },
  { to: '/economie', label: 'Économie', permission: 'economy.read' },
  { to: '/paiements', label: 'Paiements', permission: 'payments.read' },
  { to: '/duel', label: 'Duel', permission: 'duel.read' },
  { to: '/discord', label: 'Discord et Twitch', permission: 'discord.read' },
  { to: '/beta', label: 'Bêta', permission: 'beta.read' },
  { to: '/aide', label: 'Aide (Pix)', permission: 'beta.read' },
  { to: '/pix', label: 'Pix', permission: 'config.read' },
  { to: '/statistiques', label: 'Statistiques', permission: 'stats.read' },
  { to: '/configuration', label: 'Configuration', permission: 'config.read' },
  { to: '/journal', label: 'Journal', permission: 'log.read' },
];

export interface Alert {
  level: 'urgent' | 'warning' | 'info';
  text: string;
  to: string;
}

/** Cloche : signalements urgents, résultats à confirmer, saison pas prête, bot hors ligne. */
function Bell() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const load = () =>
      api<{ alerts: Alert[] }>('/admin/alerts').then(
        (r) => setAlerts(r.alerts),
        () => undefined,
      );
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const urgent = alerts.filter((a) => a.level !== 'info').length;
  return (
    <div className="bell">
      <button
        type="button"
        className="btn btn-ghost btn-small"
        aria-expanded={open}
        aria-label={`Alertes : ${alerts.length}`}
        onClick={() => setOpen((o) => !o)}
        data-testid="admin-bell"
      >
        🔔{urgent > 0 && <span className="tab-count">{urgent}</span>}
      </button>
      {open && (
        <ul className="bell-menu">
          {!alerts.length && <li className="muted">Rien à signaler.</li>}
          {alerts.map((a, i) => (
            <li key={i} className={`alert-${a.level}`}>
              <NavLink to={a.to} onClick={() => setOpen(false)}>
                {a.text}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Cadre du dashboard : menu selon les droits du rôle, recherche, cloche, session. */
export function Shell() {
  const { me, logout, can } = useSession();
  const [menu, setMenu] = useState(false);
  if (!me) return null;
  const left = Math.max(0, Math.round((new Date(me.expiresAt).getTime() - Date.now()) / 60_000));
  return (
    <div className={`admin-shell${menu ? ' menu-open' : ''}`}>
      <aside className="admin-nav">
        <p className="admin-brand">
          <Logo variant="icon" size={2} label="Pixpedia" />
          <span className="admin-tag">ADMIN</span>
        </p>
        <nav aria-label="Dashboard">
          {NAV.filter((n) => can(n.permission)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} onClick={() => setMenu(false)}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="admin-main">
        <header className="admin-top">
          <button
            type="button"
            className="btn btn-ghost btn-small admin-menu-btn"
            onClick={() => setMenu((m) => !m)}
            aria-label="Menu"
          >
            ☰
          </button>
          <GlobalSearch />
          <Bell />
          <span className="admin-who">
            <strong>{me.username}</strong>{' '}
            <span className="px-label muted">{ROLE_LABELS[me.role]}</span>
            <span className="muted small" title="Fin de session">
              {' '}
              · {Math.floor(left / 60)} h {String(left % 60).padStart(2, '0')}
            </span>
          </span>
          <button type="button" className="btn-link" onClick={() => void logout()}>
            Déconnexion
          </button>
        </header>
        <main className="admin-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { formatRemaining } from '@pixpedia/shared';
import { api } from '../api';
import { Logo, Px, Wordmark, type PxName } from '../card/pixel';
import { usePackClock } from '../packClock';
import { FeedbackButton } from './FeedbackButton';
import { useSession } from '../session';
import { useScrollRestoration } from '../useScrollRestoration';

const LINKS: { to: string; label: string; icon: PxName; end?: boolean }[] = [
  { to: '/', label: 'Accueil', icon: 'navHome', end: true },
  { to: '/codex', label: 'Classeur', icon: 'navCodex' },
  { to: '/sets', label: 'Sets', icon: 'navSets' },
  { to: '/catalogue', label: 'Catalogue', icon: 'navCatalogue' },
  { to: '/boutique', label: 'Boutique', icon: 'navShop' },
  { to: '/reglages', label: 'Profil', icon: 'navProfile' },
];

const ADMIN_LINK: (typeof LINKS)[number] = { to: '/admin', label: 'Admin', icon: 'navAdmin' };

type Mode = 'desktop' | 'tablet' | 'mobile';

function useMode(): Mode {
  const read = (): Mode =>
    window.matchMedia('(min-width: 1024px)').matches
      ? 'desktop'
      : window.matchMedia('(min-width: 768px)').matches
        ? 'tablet'
        : 'mobile';
  const [mode, setMode] = useState(read);
  useEffect(() => {
    const queries = ['(min-width: 1024px)', '(min-width: 768px)'].map((q) => window.matchMedia(q));
    const update = () => setMode(read());
    queries.forEach((q) => q.addEventListener('change', update));
    return () => queries.forEach((q) => q.removeEventListener('change', update));
  }, []);
  return mode;
}

/** Stock, prochain pack, éclats et pseudo, en bas du menu. */
function Account({ collapsed, drawer }: { collapsed: boolean; drawer: boolean }) {
  const { me, logout } = useSession();
  const { remaining, pulse } = usePackClock();
  const navigate = useNavigate();
  if (me === undefined) return null;
  if (!me) {
    return (
      <div className="sb-account">
        <NavLink to="/connexion" className="btn btn-small">
          {collapsed ? '→' : 'Connexion'}
        </NavLink>
      </div>
    );
  }
  return (
    <div className="sb-account">
      <span
        key={pulse}
        className={`px-label packs-pill${pulse ? ' stock-pulse' : ''}`}
        title="Packs disponibles"
        // Sur mobile, le compteur de référence est celui de la barre du haut.
        data-testid={drawer ? undefined : 'packs-pill'}
      >
        {me.packsAvailable}/{me.packsMax}
      </span>
      {!collapsed && (
        <span className="px-label muted sb-timer">
          {remaining === null ? 'Stock plein' : `+1 dans ${formatRemaining(remaining)}`}
        </span>
      )}
      <span className="px-label shards" title="Éclats">
        ◆ {me.shards}
        {me.boundShards > 0 && !collapsed && (
          <span className="muted" title="Éclats liés (cosmétique seulement)">
            {' '}
            · ◇ {me.boundShards}
          </span>
        )}
      </span>
      {!collapsed && (
        <span className="sb-user">
          <Link to="/reglages" className="username">
            {me.username}
          </Link>
          <button
            type="button"
            className="btn-link"
            onClick={async () => {
              await logout();
              navigate('/');
            }}
          >
            Déconnexion
          </button>
        </span>
      )}
    </div>
  );
}

function Nav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { me } = useSession();
  // Back-office : visible des admins seulement.
  const links = me?.role === 'admin' ? [...LINKS, ADMIN_LINK] : LINKS;
  return (
    <nav aria-label="Menu principal" className="sb-nav">
      {links.map((l) => (
        <NavLink
          key={l.to}
          to={l.to}
          end={l.end}
          className="sb-link"
          // Pas de glisser-déposer du lien : le geste « glisser vers la gauche » ferme le tiroir.
          draggable={false}
          title={collapsed ? l.label : undefined}
          onClick={onNavigate}
        >
          <Px name={l.icon} color="currentColor" scale={2} />
          <span className={collapsed ? 'sr-only' : undefined}>{l.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

/**
 * Menu principal à gauche : barre fixe repliable sur desktop (choix gardé dans le profil),
 * icônes seules sur tablette, tiroir sur mobile (fermé au clic dehors, Échap ou glissé vers la
 * gauche, focus gardé dedans). Caché pendant l'ouverture de packs, qui est en plein écran.
 */
export function Layout() {
  const { me, setMe } = useSession();
  const location = useLocation();
  const mode = useMode();
  useScrollRestoration();
  const [tabletOpen, setTabletOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const swipe = useRef<number | null>(null);
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const saved = me?.preferences.sidebarCollapsed;
  const desktopCollapsed = saved ?? localCollapsed;

  // Changement de page : le tiroir et la barre dépliée se referment.
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    setDrawer(false);
    setTabletOpen(false);
  }

  const closeDrawer = useCallback(() => {
    setDrawer(false);
    menuButton.current?.focus();
  }, []);

  useEffect(() => {
    if (!drawer) return;
    drawerRef.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && closeDrawer();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, closeDrawer]);

  if (location.pathname.startsWith('/ouverture')) {
    return (
      <main className="content-full">
        <Outlet />
      </main>
    );
  }

  const toggleDesktop = () => {
    const next = !desktopCollapsed;
    setLocalCollapsed(next);
    if (me) {
      setMe({ ...me, preferences: { ...me.preferences, sidebarCollapsed: next } });
      void api('/me/preferences', { method: 'PATCH', body: { sidebarCollapsed: next } }).catch(
        () => undefined,
      );
    }
  };

  /** Le focus reste dans le tiroir ouvert (Tab et Maj+Tab bouclent). */
  const trapFocus = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !drawerRef.current) return;
    const items = [...drawerRef.current.querySelectorAll<HTMLElement>('a, button, select, input')];
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  const collapsed = mode === 'desktop' ? desktopCollapsed : mode === 'tablet' ? !tabletOpen : false;

  const sidebar = (
    <aside
      ref={mode === 'mobile' ? drawerRef : undefined}
      className={`sidebar${collapsed ? ' is-collapsed' : ''}${mode === 'mobile' ? ' is-drawer' : ''}${drawer ? ' is-open' : ''}`}
      data-testid="sidebar"
      aria-hidden={mode === 'mobile' && !drawer ? true : undefined}
      inert={mode === 'mobile' && !drawer ? true : undefined}
      onKeyDown={mode === 'mobile' ? trapFocus : undefined}
      onPointerDown={(e) => {
        if (mode === 'mobile') swipe.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (swipe.current !== null && e.clientX - swipe.current < -60) {
          swipe.current = null;
          closeDrawer();
        }
      }}
      onPointerUp={() => (swipe.current = null)}
      {...(mode === 'mobile' ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Menu' } : {})}
    >
      <Link to="/" className="sb-brand" aria-label="Pixpedia, accueil">
        <Logo size={collapsed ? 26 : 22} />
        {!collapsed && <Wordmark fs={14} />}
      </Link>
      <Nav collapsed={collapsed} onNavigate={() => setDrawer(false)} />
      <div className="sb-bottom">
        <FeedbackButton compact={collapsed} />
        <Account collapsed={collapsed} drawer={mode === 'mobile'} />
        {mode !== 'mobile' && (
          <button
            type="button"
            className="sb-toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'}
            onClick={() => (mode === 'desktop' ? toggleDesktop() : setTabletOpen((o) => !o))}
          >
            {collapsed ? '»' : '«'}
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <div className={`shell shell-${mode}${collapsed ? ' shell-collapsed' : ''}`}>
      {mode === 'mobile' && (
        <header className="mobilebar">
          <button
            ref={menuButton}
            type="button"
            className="sb-menu"
            aria-label="Ouvrir le menu"
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
          >
            <Px name="navMenu" color="currentColor" scale={3} />
          </button>
          <Link to="/" className="sb-brand" aria-label="Pixpedia, accueil">
            <Logo size={20} />
            <Wordmark fs={12} />
          </Link>
          {me && (
            <span className="px-label packs-pill mobile-pill" data-testid="packs-pill">
              {me.packsAvailable}/{me.packsMax}
            </span>
          )}
        </header>
      )}
      {mode === 'mobile' && drawer && (
        <div className="sb-backdrop" data-testid="sidebar-backdrop" onClick={closeDrawer} />
      )}
      {sidebar}
      <div className="shell-main">
        <main className="content">
          <Outlet />
        </main>
        <footer className="footer">
          Projet non officiel, sans lien avec les éditeurs. Données :{' '}
          <a href="https://www.igdb.com" target="_blank" rel="noreferrer">
            IGDB.com
          </a>
          <br />
          <Link to="/mentions-legales">Mentions légales</Link> ·{' '}
          <Link to="/confidentialite">Confidentialité</Link> · <Link to="/cgu">CGU</Link>
        </footer>
      </div>
    </div>
  );
}

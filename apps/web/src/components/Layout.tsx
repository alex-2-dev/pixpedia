import { InstallButton } from './AppLinks';
import { AchievementToast } from './AchievementToast';
import { PackNotice } from './PackNotice';
import { PixDirector } from '../pix/PixDirector';
import { PixHelp } from '../pix/PixHelp';
import { PixLoading, PixMoments } from '../pix/PixMoments';
import { MaintenanceBanner } from './MaintenanceBanner';
import { ThemePreviewBanner } from './ThemePreviewBanner';
import { BetaBanner } from './BetaBanner';
import { setSoundEnabled, setSoundVolume } from '../sound/sfx';
import { HofBanner } from './HofBanner';
import { useHofStream } from './useHofStream';
import { useOAuthProviders } from './community/oauth';
import { NotificationBell } from './community/NotificationBell';
import { Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { formatRemaining } from '@pixpedia/shared';
import { api } from '../api';
import { Px, type PxName } from '../card/pixel';
import { Logo } from '../brand/Logo';
import { usePackClock } from '../packClock';
import { FeedbackButton } from './FeedbackButton';
import { useFeature } from '../flags';
import { useSession } from '../session';
import { AccountSwitcher, SwitchedBanner } from './AccountSwitcher';
import { useScrollRestoration } from '../useScrollRestoration';
import { useUiTheme } from '../uiTheme';
import { ManageCookiesLink } from '../ads/ManageCookiesLink';

/** Dashboard : sur un autre hôte que le jeu en prod (`VITE_ADMIN_URL`, fixé au build). */
const ADMIN_URL =
  (import.meta.env.VITE_ADMIN_URL as string | undefined) || `${import.meta.env.BASE_URL}admin/`;

const LINKS: { to: string; label: string; icon: PxName; end?: boolean }[] = [
  { to: '/', label: 'Accueil', icon: 'navHome', end: true },
  { to: '/codex', label: 'Classeur', icon: 'navCodex' },
  { to: '/sets', label: 'Sets', icon: 'navSets' },
  { to: '/catalogue', label: 'Catalogue', icon: 'navCatalogue' },
  { to: '/boutique', label: 'Boutique', icon: 'navShop' },
  { to: '/moi', label: 'Profil', icon: 'navProfile' },
];

const SEASON_LINK: (typeof LINKS)[number] = { to: '/saison', label: 'Saison', icon: 'navSeason' };
const FORGE_LINK: (typeof LINKS)[number] = { to: '/forge', label: 'Forge', icon: 'navForge' };
const OCTETS_LINK: (typeof LINKS)[number] = { to: '/octets', label: 'Octets', icon: 'navShop' };
const PLUS_LINK: (typeof LINKS)[number] = { to: '/abonnement', label: 'Pixpedia+', icon: 'crown' };
const COMBAT_LINK: (typeof LINKS)[number] = { to: '/combat', label: 'Combat', icon: 'swords' };
const EVENTS_LINK: (typeof LINKS)[number] = {
  to: '/evenements',
  label: 'Événements',
  icon: 'navEvents',
};
const MARKET_LINK: (typeof LINKS)[number] = { to: '/marche', label: 'Marché', icon: 'navMarket' };
const SETTINGS_LINK: (typeof LINKS)[number] = {
  to: '/reglages',
  label: 'Paramètres',
  icon: 'gear',
};
const QUESTS_LINK: (typeof LINKS)[number] = { to: '/quetes', label: 'Quêtes', icon: 'trophy' };
const FRIENDS_LINK: (typeof LINKS)[number] = {
  to: '/communaute',
  label: 'Communauté',
  icon: 'navFriends',
};

/**
 * Barre d'onglets du bas, sur mobile : 4 onglets fixes et « Plus », qui ouvre le menu complet.
 * Le 3e onglet devient « Saison » avec le lot 3 (page Saison, onglet fixe de la maquette).
 */
const TABS: (typeof LINKS)[number][] = [
  { to: '/', label: 'Accueil', icon: 'navHome', end: true },
  { to: '/codex', label: 'Classeur', icon: 'navCodex' },
  { to: '/sets', label: 'Sets', icon: 'navSets' },
  { to: '/moi', label: 'Profil', icon: 'navProfile' },
];

function TabBar({
  moreButton,
  moreOpen,
  onMore,
}: {
  moreButton: React.RefObject<HTMLButtonElement | null>;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const { me } = useSession();
  const { pathname } = useLocation();
  // Lot 3 ouvert : « Saison » remplace « Sets » (toujours dans le menu « Plus »).
  const seasons = useFeature('FEATURE_SEASONS');
  const tabs = seasons ? TABS.map((t) => (t.to === '/sets' ? SEASON_LINK : t)) : TABS;
  return (
    <nav className="tabbar" aria-label="Onglets" data-testid="tabbar">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          data-pix-target={t.to.slice(1) || 'accueil'}
          // Profil hors connexion : la page de connexion.
          to={t.to === '/moi' && me === null ? '/connexion' : t.to}
          end={t.end}
          // Profil : actif aussi sur son profil public, son éditeur et les paramètres.
          className={({ isActive }) =>
            `tab-link${isActive || (t.to === '/moi' && isMine(pathname, me?.username)) ? ' active' : ''}`
          }
          draggable={false}
        >
          <Px name={t.icon} color="currentColor" scale={2} />
          <span>{t.label}</span>
        </NavLink>
      ))}
      <button
        ref={moreButton}
        type="button"
        className="tab-link"
        aria-label="Plus : menu complet"
        aria-expanded={moreOpen}
        aria-haspopup="dialog"
        onClick={onMore}
      >
        <Px name="navMenu" color="currentColor" scale={2} />
        <span>Plus</span>
      </button>
    </nav>
  );
}

/** Pages « à soi » : son profil public, son éditeur de profil, ses paramètres. */
const isMine = (pathname: string, username: string | undefined) =>
  pathname === '/profil' ||
  pathname === '/reglages' ||
  (!!username &&
    decodeURIComponent(pathname).toLowerCase() === `/joueur/${username.toLowerCase()}`);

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
  const { me } = useSession();
  const { remaining, pulse } = usePackClock();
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
          <AccountSwitcher />
        </span>
      )}
    </div>
  );
}

function Nav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { me } = useSession();
  const seasons = useFeature('FEATURE_SEASONS');
  const duel = useFeature('FEATURE_DUEL');
  const community = useFeature('FEATURE_COMMUNITY');
  const market = useFeature('FEATURE_MARKET');
  const eventsOn = useFeature('FEATURE_EVENTS');
  const forgeOn = useFeature('FEATURE_FORGE_PAGE');
  const octetsOn = useFeature('FEATURE_PAYMENTS');
  const plusOn = useFeature('FEATURE_SUBSCRIPTION');
  const base = [
    LINKS[0]!,
    ...(seasons ? [SEASON_LINK] : []),
    ...(duel ? [COMBAT_LINK] : []),
    ...LINKS.slice(1, -1),
    ...(forgeOn && me ? [FORGE_LINK] : []),
    ...(me ? [QUESTS_LINK] : []),
    ...(eventsOn && me ? [EVENTS_LINK] : []),
    ...(market && me ? [MARKET_LINK] : []),
    ...(octetsOn && me ? [OCTETS_LINK] : []),
    ...(plusOn && me ? [PLUS_LINK] : []),
    ...(community && me ? [FRIENDS_LINK] : []),
    LINKS[LINKS.length - 1]!,
    ...(me ? [SETTINGS_LINK] : []),
  ];
  const links = base;
  // Dashboard admin : application à part, lien pour l'équipe seulement.
  const staff = !!me && me.role !== 'player';
  return (
    <nav aria-label="Menu principal" className="sb-nav">
      {links.map((l) => (
        <NavLink
          key={l.to}
          to={l.to}
          end={l.end}
          data-pix-target={l.to.slice(1) || 'accueil'}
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
      {staff && (
        <a
          href={ADMIN_URL}
          className="sb-link"
          draggable={false}
          title={collapsed ? 'Admin' : undefined}
          onClick={onNavigate}
          data-testid="nav-admin"
        >
          <Px name="navAdmin" color="currentColor" scale={2} />
          <span className={collapsed ? 'sr-only' : undefined}>Admin</span>
        </a>
      )}
    </nav>
  );
}

/**
 * Menu principal : barre fixe repliable à gauche sur desktop (choix gardé dans le profil),
 * icônes seules sur tablette. Sur mobile, barre d'onglets en bas ; « Plus » ouvre le menu
 * complet en tiroir (fermé au clic dehors, Échap ou glissé vers la gauche, focus gardé dedans).
 * Caché pendant l'ouverture de packs, qui est en plein écran.
 */
export function Layout() {
  const { me, setMe } = useSession();
  const location = useLocation();
  const mode = useMode();
  useScrollRestoration();
  // Thème d'interface de la saison (ou celui choisi dans le profil).
  useUiTheme();
  // Lien vers le serveur Discord officiel (§25.3), si l'invitation est configurée.
  const { discordInvite } = useOAuthProviders();
  // Bandeau Hall of Fame en direct (pas pendant une ouverture de pack, plein écran).
  const hof = useHofStream(location.pathname.startsWith('/ouverture'));
  // Sons (lot 6) : option du profil, coupés tant que le lot est fermé.
  const sounds = useFeature('FEATURE_TRADES');
  useEffect(() => {
    setSoundEnabled(sounds && (me?.preferences.sound ?? true));
    setSoundVolume(me?.preferences.soundVolume ?? 0.5);
  }, [sounds, me?.preferences.sound, me?.preferences.soundVolume]);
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

  // Hauteur de la barre d'onglets, pour que bandeaux et toasts passent au-dessus.
  const tabbar = mode === 'mobile' && !location.pathname.startsWith('/ouverture');
  useEffect(() => {
    if (!tabbar) return;
    document.documentElement.dataset.tabbar = '';
    return () => {
      delete document.documentElement.dataset.tabbar;
    };
  }, [tabbar]);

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
        {/* Pages chargées à la demande (05/12) : l'en-tête reste, Pix patiente dans le contenu. */}
        <Suspense fallback={<PixLoading />}>
          <Outlet />
        </Suspense>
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
        {/* Logo complet sur ordinateur, livre seul replié ou sur mobile. */}
        {collapsed || mode === 'mobile' ? (
          <Logo variant="icon" size={2} />
        ) : (
          <Logo variant="full" size={2} />
        )}
      </Link>
      <Nav collapsed={collapsed} onNavigate={() => setDrawer(false)} />
      <div className="sb-bottom">
        {discordInvite && (
          <a
            href={discordInvite}
            target="_blank"
            rel="noreferrer"
            className="sb-discord px-label"
            title={collapsed ? 'Discord officiel' : undefined}
          >
            {collapsed ? 'DC' : 'Discord officiel ↗'}
          </a>
        )}
        {!collapsed && <InstallButton className="btn-link sb-install px-label" />}
        {mode !== 'mobile' && <NotificationBell />}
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
          <Link to="/" className="sb-brand" aria-label="Pixpedia, accueil">
            <Logo variant="icon" size={2} />
          </Link>
          {me && (
            <>
              <span className="px-label packs-pill mobile-pill" data-testid="packs-pill">
                {me.packsAvailable}/{me.packsMax}
              </span>
              <span className="px-label shards" title="Éclats">
                ◆ {me.shards}
              </span>
              <NotificationBell />
            </>
          )}
        </header>
      )}
      {mode === 'mobile' && (
        <TabBar moreButton={menuButton} moreOpen={drawer} onMore={() => setDrawer(true)} />
      )}
      {mode === 'mobile' && drawer && (
        <div className="sb-backdrop" data-testid="sidebar-backdrop" onClick={closeDrawer} />
      )}
      {sidebar}
      <SwitchedBanner />
      <BetaBanner />
      <MaintenanceBanner />
      <ThemePreviewBanner />
      <AchievementToast />
      <PackNotice />
      <PixDirector />
      <PixHelp />
      <PixMoments />
      {hof.drop && <HofBanner key={hof.drop.id} drop={hof.drop} onDismiss={hof.dismiss} />}
      <div className="shell-main">
        <main className="content">
          {/* Pages chargées à la demande (05/12) : l'en-tête reste, Pix patiente dans le contenu. */}
          <Suspense fallback={<PixLoading />}>
            <Outlet />
          </Suspense>
        </main>
        {/* Duel : plein écran sans défilement (retours B2), pas de pied de page. */}
        {!location.pathname.startsWith('/combat/duel/') && (
          <footer className="footer">
            Jeu indépendant du studio Alex². Données des jeux :{' '}
            <a href="https://www.igdb.com" target="_blank" rel="noreferrer">
              IGDB
            </a>
            , partenaire officiel. Noms et jaquettes des jeux : © leurs éditeurs.
            <br />
            <Link to="/mentions-legales">Mentions légales</Link> ·{' '}
            <Link to="/confidentialite">Confidentialité</Link> · <Link to="/cgu">CGU</Link> ·{' '}
            <Link to="/cgv">CGV</Link> · <Link to="/partenaires">Partenaires</Link>
            <ManageCookiesLink />
          </footer>
        )}
      </div>
    </div>
  );
}

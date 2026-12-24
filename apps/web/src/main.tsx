import { PixLoading } from './pix/PixMoments';
import { lazy, StrictMode, Suspense, useEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { installErrorReporting } from './report-errors';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { LaunchGate } from './components/LaunchGate';
import { VerifyEmail } from './components/EmailVerification';
import { ForgotPassword, Login, Register, ResetPassword } from './pages/Auth';
import { NotFound } from './pix/PixMoments';
import { Home } from './pages/Home';
import { FlagsProvider } from './flags';
import { AdsProvider } from './ads/AdsProvider';
import { PackClockProvider } from './packClock';
import { SessionProvider, useSession } from './session';
import './styles.css';
import './themes/press-start.css';
import './themes/console-wars.css';
import { takePreviewFromUrl } from './uiTheme';
import { listenInstallPrompt } from './install';
import './pix/pix.css';

/**
 * Pages chargées à la demande (05/12) : le premier affichage ne télécharge que l'accueil, la
 * connexion et le cadre ; chaque autre page arrive au premier passage (puis reste dans le cache
 * du service worker, hors ligne compris).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- props propres à chaque page
function page<K extends string, C extends ComponentType<any>>(
  load: () => Promise<Record<K, C>>,
  name: K,
) {
  return lazy(() => load().then((m) => ({ default: m[name] })));
}
const Referral = page(() => import('./pages/Referral'), 'Referral');
const EventDetail = page(() => import('./pages/Events'), 'EventDetail');
const Events = page(() => import('./pages/Events'), 'Events');
const Market = page(() => import('./pages/Market'), 'Market');
const Achievements = page(() => import('./pages/community/Achievements'), 'Achievements');
const Quests = page(() => import('./pages/community/Quests'), 'Quests');
const MyPix = page(() => import('./pages/community/MyPix'), 'MyPix');
const TradeNew = page(() => import('./pages/community/Trades'), 'TradeNew');
const Trades = page(() => import('./pages/community/Trades'), 'Trades');
const GiftNew = page(() => import('./pages/community/Gifts'), 'GiftNew');
const TradeBoard = page(() => import('./pages/community/TradeBoard'), 'TradeBoard');
const Clan = page(() => import('./pages/community/Clan'), 'Clan');
const ClanPublic = page(() => import('./pages/community/ClanPublic'), 'ClanPublic');
const Feed = page(() => import('./pages/community/Feed'), 'Feed');
const Friends = page(() => import('./pages/community/Friends'), 'Friends');
const LinkedAccounts = page(() => import('./pages/community/LinkedAccounts'), 'LinkedAccounts');
const RenderCardPage = page(() => import('./pages/Render'), 'RenderCardPage');
const RenderProfilePage = page(() => import('./pages/Render'), 'RenderProfilePage');
const MyProfile = page(() => import('./pages/community/MyProfile'), 'MyProfile');
const Profile = page(() => import('./pages/community/Profile'), 'Profile');
const ProfileEdit = page(() => import('./pages/community/ProfileEdit'), 'ProfileEdit');
const Forge = page(() => import('./pages/Forge'), 'Forge');
const Octets = page(() => import('./pages/Octets'), 'Octets');
const Subscription = page(() => import('./pages/Subscription'), 'Subscription');
const Purchases = page(() => import('./pages/Purchases'), 'Purchases');
const LegalNotice = page(() => import('./pages/Legal'), 'LegalNotice');
const Privacy = page(() => import('./pages/Legal'), 'Privacy');
const Terms = page(() => import('./pages/Legal'), 'Terms');
const Sales = page(() => import('./pages/Legal'), 'Sales');
const Partners = page(() => import('./pages/Partners'), 'Partners');
const CardDetail = page(() => import('./pages/CardDetail'), 'CardDetail');
const Catalogue = page(() => import('./pages/Catalogue'), 'Catalogue');
const Collection = page(() => import('./pages/Collection'), 'Collection');
const DevAnimations = page(() => import('./pages/DevAnimations'), 'DevAnimations');
const Duplicates = page(() => import('./pages/Duplicates'), 'Duplicates');
const Preregistration = page(() => import('./pages/Preregistration'), 'Preregistration');
const PreregistrationConfirm = page(
  () => import('./pages/Preregistration'),
  'PreregistrationConfirm',
);
const PreregistrationUnsubscribe = page(
  () => import('./pages/Preregistration'),
  'PreregistrationUnsubscribe',
);
const Gallery = page(() => import('./pages/Gallery'), 'Gallery');
const SetDetail = page(() => import('./pages/SetDetail'), 'SetDetail');
const Settings = page(() => import('./pages/Settings'), 'Settings');
const DevCards = page(() => import('./pages/DevCards'), 'DevCards');
const DevPix = page(() => import('./pages/DevPix'), 'DevPix');
const Season = page(() => import('./pages/Season'), 'Season');
const Album = page(() => import('./pages/Albums'), 'Album');
const Albums = page(() => import('./pages/Albums'), 'Albums');
const Combat = page(() => import('./pages/combat/Combat'), 'Combat');
const DeckBuilder = page(() => import('./pages/combat/DeckBuilder'), 'DeckBuilder');
const Duel = page(() => import('./pages/combat/Duel'), 'Duel');
const Sets = page(() => import('./pages/Sets'), 'Sets');
const Shop = page(() => import('./pages/Shop'), 'Shop');
const OpenPack = page(() => import('./pages/OpenPack'), 'OpenPack');

/** Routes réservées aux joueurs connectés. */
/**
 * Ancien service worker du jeu qui a servi sa propre page à la place du dashboard admin :
 * on le désinscrit et on recharge, le serveur sert alors la vraie application admin.
 */
function AdminRedirect() {
  useEffect(() => {
    // Une seule tentative (pas de boucle si le serveur renvoie quand même le jeu, ex. en dev).
    const KEY = 'px-admin-redirect';
    try {
      if (sessionStorage.getItem(KEY)) return;
      sessionStorage.setItem(KEY, '1');
    } catch {
      return;
    }
    const go = () => window.location.replace(window.location.href);
    const sw = navigator.serviceWorker;
    if (!sw) return go();
    void sw
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .finally(go);
  }, []);
  return (
    <p className="muted center">
      Ouverture du dashboard… <a href={window.location.href}>Ouvrir</a>
    </p>
  );
}

function Private({ children }: { children: React.ReactElement }) {
  const { me } = useSession();
  if (me === undefined) return <PixLoading />;
  return me ? children : <Navigate to="/connexion" replace />;
}

/** Remonte l'écran d'ouverture à chaque nouveau pack (nouvelle clé d'idempotence). */
function OpenPackRoute() {
  const location = useLocation();
  return <OpenPack key={location.key} />;
}

// Nouvelle version déployée : le service worker la prend tout de suite et la page se
// recharge, au lieu de garder l'ancienne jusqu'au deuxième rechargement. Vérification au
// chargement puis toutes les 30 minutes (un tirage en cours reprend via l’état de l’historique).
installErrorReporting();

registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (registration) setInterval(() => void registration.update(), 30 * 60_000);
  },
});

// Lien « aperçu du thème » du dashboard (`?apercu-theme=S1`) : gardé, puis retiré de l'adresse.
takePreviewFromUrl();
// Invite « Installer l'appli » : gardée dès le chargement, elle arrive avant React (06/12).
listenInstallPrompt();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {/* En prod, le jeu vit sous /pixpedia/ (VITE_BASE) ; en dev, à la racine. */}
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <SessionProvider>
        <FlagsProvider>
          <AdsProvider>
            <PackClockProvider>
              <Suspense fallback={<PixLoading />}>
                <LaunchGate>
                  <Routes>
                    {/* Images du bot Discord (service de rendu), sans menu. */}
                    <Route path="rendu/carte/:copyId" element={<RenderCardPage />} />
                    <Route path="rendu/profil/:userId" element={<RenderProfilePage />} />
                    <Route element={<Layout />}>
                      <Route index element={<Home />} />
                      <Route path="connexion" element={<Login />} />
                      <Route path="mot-de-passe-oublie" element={<ForgotPassword />} />
                      <Route path="mot-de-passe-oublie/nouveau" element={<ResetPassword />} />
                      <Route path="inscription" element={<Register />} />
                      <Route path="preinscription" element={<Preregistration />} />
                      <Route path="preinscription/confirmer" element={<PreregistrationConfirm />} />
                      <Route
                        path="preinscription/desinscription"
                        element={<PreregistrationUnsubscribe />}
                      />
                      <Route
                        path="ouverture"
                        element={
                          <Private>
                            <OpenPackRoute />
                          </Private>
                        }
                      />
                      <Route
                        path="codex"
                        element={
                          <Private>
                            <Collection />
                          </Private>
                        }
                      />
                      <Route
                        path="codex/doublons"
                        element={
                          <Private>
                            <Duplicates />
                          </Private>
                        }
                      />
                      <Route
                        path="combat"
                        element={
                          <Private>
                            <Combat />
                          </Private>
                        }
                      />
                      <Route
                        path="combat/deck/:id"
                        element={
                          <Private>
                            <DeckBuilder />
                          </Private>
                        }
                      />
                      <Route
                        path="combat/duel/:id"
                        element={
                          <Private>
                            <Duel />
                          </Private>
                        }
                      />
                      <Route
                        path="albums"
                        element={
                          <Private>
                            <Albums />
                          </Private>
                        }
                      />
                      <Route
                        path="albums/:code"
                        element={
                          <Private>
                            <Album />
                          </Private>
                        }
                      />
                      {/* Ancien nom, gardé pour les liens existants. */}
                      <Route path="classeur" element={<Navigate to="/codex" replace />} />
                      <Route
                        path="reglages"
                        element={
                          <Private>
                            <Settings />
                          </Private>
                        }
                      />
                      <Route path="carte/:id" element={<CardDetail />} />
                      <Route
                        path="joueur/:username"
                        element={
                          <Private>
                            <Profile />
                          </Private>
                        }
                      />
                      <Route
                        path="communaute"
                        element={
                          <Private>
                            <Feed />
                          </Private>
                        }
                      />
                      <Route
                        path="clan"
                        element={
                          <Private>
                            <Clan />
                          </Private>
                        }
                      />
                      <Route
                        path="clans/:tag"
                        element={
                          <Private>
                            <ClanPublic />
                          </Private>
                        }
                      />
                      <Route
                        path="evenements"
                        element={
                          <Private>
                            <Events />
                          </Private>
                        }
                      />
                      <Route
                        path="evenements/:code"
                        element={
                          <Private>
                            <EventDetail />
                          </Private>
                        }
                      />
                      <Route
                        path="marche"
                        element={
                          <Private>
                            <Market />
                          </Private>
                        }
                      />
                      <Route
                        path="parrainage"
                        element={
                          <Private>
                            <Referral />
                          </Private>
                        }
                      />
                      <Route
                        path="moi/pix"
                        element={
                          <Private>
                            <MyPix />
                          </Private>
                        }
                      />
                      <Route
                        path="quetes"
                        element={
                          <Private>
                            <Quests />
                          </Private>
                        }
                      />
                      <Route
                        path="succes"
                        element={
                          <Private>
                            <Achievements />
                          </Private>
                        }
                      />
                      <Route
                        path="echanges"
                        element={
                          <Private>
                            <Trades />
                          </Private>
                        }
                      />
                      <Route
                        path="dons/nouveau/:username"
                        element={
                          <Private>
                            <GiftNew />
                          </Private>
                        }
                      />
                      {/* Don par pseudo, ou depuis la fiche d'une carte (« Offrir », 12/12). */}
                      <Route
                        path="dons/nouveau"
                        element={
                          <Private>
                            <GiftNew />
                          </Private>
                        }
                      />
                      <Route
                        path="bourse"
                        element={
                          <Private>
                            <TradeBoard />
                          </Private>
                        }
                      />
                      <Route
                        path="echanges/nouveau/:username"
                        element={
                          <Private>
                            <TradeNew />
                          </Private>
                        }
                      />
                      <Route
                        path="amis"
                        element={
                          <Private>
                            <Friends />
                          </Private>
                        }
                      />
                      <Route
                        path="moi"
                        element={
                          <Private>
                            <MyProfile />
                          </Private>
                        }
                      />
                      <Route
                        path="moi/comptes-lies"
                        element={
                          <Private>
                            <LinkedAccounts />
                          </Private>
                        }
                      />
                      <Route
                        path="profil"
                        element={
                          <Private>
                            <ProfileEdit />
                          </Private>
                        }
                      />
                      <Route path="sets" element={<Sets />} />
                      <Route
                        path="saison"
                        element={
                          <Private>
                            <Season />
                          </Private>
                        }
                      />
                      <Route path="catalogue" element={<Catalogue />} />
                      <Route path="boutique" element={<Shop />} />
                      <Route
                        path="octets"
                        element={
                          <Private>
                            <Octets />
                          </Private>
                        }
                      />
                      <Route
                        path="abonnement"
                        element={
                          <Private>
                            <Subscription />
                          </Private>
                        }
                      />
                      <Route
                        path="achats"
                        element={
                          <Private>
                            <Purchases />
                          </Private>
                        }
                      />
                      <Route
                        path="forge"
                        element={
                          <Private>
                            <Forge />
                          </Private>
                        }
                      />
                      <Route path="verifier-email" element={<VerifyEmail />} />
                      <Route path="mentions-legales" element={<LegalNotice />} />
                      <Route path="confidentialite" element={<Privacy />} />
                      <Route path="cgu" element={<Terms />} />
                      <Route path="cgv" element={<Sales />} />
                      <Route path="partenaires" element={<Partners />} />
                      <Route path="sets/:type/:key" element={<SetDetail />} />
                      {import.meta.env.DEV && <Route path="galerie" element={<Gallery />} />}
                      {import.meta.env.DEV && (
                        <Route path="dev/animations" element={<DevAnimations />} />
                      )}
                      {import.meta.env.DEV && <Route path="dev/cards" element={<DevCards />} />}
                      {import.meta.env.DEV && <Route path="dev/pix" element={<DevPix />} />}
                      <Route path="admin/*" element={<AdminRedirect />} />
                      <Route path="*" element={<NotFound />} />
                    </Route>
                  </Routes>
                </LaunchGate>
              </Suspense>
            </PackClockProvider>
          </AdsProvider>
        </FlagsProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);

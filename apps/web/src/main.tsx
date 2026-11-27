import { PixLoading } from './pix/PixMoments';
import { Referral } from './pages/Referral';
import { EventDetail, Events } from './pages/Events';
import { Market } from './pages/Market';
import { Achievements } from './pages/community/Achievements';
import { Quests } from './pages/community/Quests';
import { MyPix } from './pages/community/MyPix';
import { TradeNew, Trades } from './pages/community/Trades';
import { Clan } from './pages/community/Clan';
import { ClanPublic } from './pages/community/ClanPublic';
import { Feed } from './pages/community/Feed';
import { Friends } from './pages/community/Friends';
import { LinkedAccounts } from './pages/community/LinkedAccounts';
import { RenderCardPage, RenderProfilePage } from './pages/Render';
import { MyProfile } from './pages/community/MyProfile';
import { Profile } from './pages/community/Profile';
import { ProfileEdit } from './pages/community/ProfileEdit';
import { Forge } from './pages/Forge';
import { Octets } from './pages/Octets';
import { Purchases } from './pages/Purchases';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { VerifyEmail } from './components/EmailVerification';
import { ForgotPassword, Login, Register, ResetPassword } from './pages/Auth';
import { LegalNotice, Privacy, Terms, Sales } from './pages/Legal';
import { CardDetail } from './pages/CardDetail';
import { Catalogue } from './pages/Catalogue';
import { Collection } from './pages/Collection';
import { DevAnimations } from './pages/DevAnimations';
import { Duplicates } from './pages/Duplicates';
import {
  Preregistration,
  PreregistrationConfirm,
  PreregistrationUnsubscribe,
} from './pages/Preregistration';
import { Gallery } from './pages/Gallery';
import { SetDetail } from './pages/SetDetail';
import { Settings } from './pages/Settings';
import { DevCards } from './pages/DevCards';
import { DevPix } from './pages/DevPix';
import { NotFound } from './pix/PixMoments';
import { Season } from './pages/Season';
import { Album, Albums } from './pages/Albums';
import { Combat } from './pages/combat/Combat';
import { DeckBuilder } from './pages/combat/DeckBuilder';
import { Duel } from './pages/combat/Duel';
import { Sets } from './pages/Sets';
import { Shop } from './pages/Shop';
import { Home } from './pages/Home';
import { OpenPack } from './pages/OpenPack';
import { FlagsProvider } from './flags';
import { AdsProvider } from './ads/AdsProvider';
import { PackClockProvider } from './packClock';
import { SessionProvider, useSession } from './session';
import './styles.css';
import './themes/press-start.css';
import './pix/pix.css';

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
// chargement puis toutes les 30 minutes (un tirage en cours reprend via `?reprise=`).
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (registration) setInterval(() => void registration.update(), 30 * 60_000);
  },
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {/* En prod, le jeu vit sous /pixpedia/ (VITE_BASE) ; en dev, à la racine. */}
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <SessionProvider>
        <FlagsProvider>
          <AdsProvider>
            <PackClockProvider>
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
            </PackClockProvider>
          </AdsProvider>
        </FlagsProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);

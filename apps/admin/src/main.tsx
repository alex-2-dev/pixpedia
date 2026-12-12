import { StrictMode, type ReactNode } from 'react';
import { PixAdminPage } from './pages/PixAdmin';
import { HelpPage } from './pages/Help';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Permission } from '@pixpedia/shared';
import '@web/styles.css';
import '@web/pix/pix.css';
import './admin.css';
import { DialogsProvider } from './components/Dialogs';
import { NAV, Shell } from './components/Shell';
import { CataloguePage } from './pages/Catalogue';
import { DiscordPage } from './pages/Discord';
import { DuelPage, EconomyPage } from './pages/Economy';
import { PaymentsPage } from './pages/Payments';
import { Home } from './pages/Home';
import { PlayerSheet, PlayersPage } from './pages/Players';
import { GiftsPage } from './pages/Gifts';
import {
  BetaPage,
  ConfigPage,
  EventsPage,
  JournalPage,
  ModerationPage,
  SeasonsPage,
} from './pages/Sections';
import { Login } from './pages/Login';
import { StatsPage } from './pages/Stats';
import { SessionProvider, useSession } from './session';

/** Page pas encore migrée (étapes suivantes de la partie B). */
function Soon({ label }: { label: string }) {
  return (
    <section>
      <h1>{label}</h1>
      <p className="muted">Arrive à l’étape suivante.</p>
    </section>
  );
}

/** Page réservée à une permission ; sinon un message (l'API refuse de toute façon). */
function Guard({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useSession();
  return can(permission) ? children : <p className="error">Ton rôle n’a pas accès à cette page.</p>;
}

function App() {
  const { me } = useSession();
  if (me === undefined) return <p className="muted center">Chargement…</p>;
  if (!me || !me.verified) return <Login />;
  const pages: Record<string, ReactNode> = {
    '/': <Home />,
    '/joueurs': <PlayersPage />,
    '/dons': <GiftsPage />,
    '/moderation': <ModerationPage />,
    '/catalogue': <CataloguePage />,
    '/saisons': <SeasonsPage />,
    '/evenements': <EventsPage />,
    '/economie': <EconomyPage />,
    '/paiements': <PaymentsPage />,
    '/duel': <DuelPage />,
    '/discord': <DiscordPage />,
    '/beta': <BetaPage />,
    '/aide': <HelpPage />,
    '/pix': <PixAdminPage />,
    '/statistiques': <StatsPage />,
    '/configuration': <ConfigPage />,
    '/journal': <JournalPage />,
  };
  return (
    <Routes>
      <Route element={<Shell />}>
        {NAV.map((n) => (
          <Route
            key={n.to}
            path={n.to === '/' ? undefined : n.to.slice(1)}
            index={n.to === '/'}
            element={
              <Guard permission={n.permission}>{pages[n.to] ?? <Soon label={n.label} />}</Guard>
            }
          />
        ))}
        <Route
          path="joueurs/:id"
          element={
            <Guard permission="players.read">
              <PlayerSheet />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <SessionProvider>
        <DialogsProvider>
          <App />
        </DialogsProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);

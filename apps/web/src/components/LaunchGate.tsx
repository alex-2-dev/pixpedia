import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { countdownParts, launchGate } from '@pixpedia/shared';
import { api } from '../api';
import { Logo } from '../brand/Logo';
import { Preregistration } from '../pages/Preregistration';
import { PixLoading } from '../pix/PixMoments';
import { useSession } from '../session';

/**
 * Hôtes du jeu, fixés au build (12/12) : `VITE_PLAY_HOST=play.pixpedia.fr`,
 * `VITE_BETA_HOST=beta.pixpedia.fr`. Absents (dev, tests) : aucun écran de lancement.
 */
const PLAY_HOST = (import.meta.env.VITE_PLAY_HOST as string | undefined) || undefined;
const BETA_HOST = (import.meta.env.VITE_BETA_HOST as string | undefined) || undefined;

/** Date d'ouverture (réglage `preregistration.openedAt`), lue une fois au chargement. */
function useOpenedAt(enabled: boolean) {
  const [state, setState] = useState<{ ready: boolean; openedAt: string | null }>({
    ready: !enabled,
    openedAt: null,
  });
  useEffect(() => {
    if (!enabled) return;
    api<{ openedAt: string | null }>('/preregistration/stats').then(
      (s) => setState({ ready: true, openedAt: s.openedAt ?? null }),
      // API injoignable : on laisse passer (le jeu affichera ses propres erreurs).
      () => setState({ ready: true, openedAt: null }),
    );
  }, [enabled]);
  return state;
}

/** Heure du serveur, rafraîchie chaque seconde (le compte à rebours bascule tout seul à zéro). */
function useServerNow(clockOffset: number) {
  const [now, setNow] = useState(() => new Date(Date.now() + clockOffset));
  useEffect(() => {
    const id = setInterval(() => setNow(new Date(Date.now() + clockOffset)), 1000);
    return () => clearInterval(id);
  }, [clockOffset]);
  return now;
}

/**
 * Sous-domaines : `play.` montre le compte à rebours et la pré-inscription jusqu'au lancement de
 * la S1, puis le jeu ; `beta.` renvoie alors vers `play.` (règle pure `launchGate`, shared).
 */
export function LaunchGate({ children }: { children: ReactNode }) {
  const host = typeof window === 'undefined' ? '' : window.location.hostname;
  const enabled = !!PLAY_HOST && (host === PLAY_HOST || host === BETA_HOST);
  const { me, clockOffset } = useSession();
  const { ready, openedAt } = useOpenedAt(enabled);
  const now = useServerNow(clockOffset);
  const location = useLocation();
  if (!enabled) return <>{children}</>;
  // Session ou date pas encore connues : on attend plutôt que de montrer un écran puis l'autre.
  if (!ready || me === undefined) return <PixLoading />;
  const gate = launchGate({
    host,
    playHost: PLAY_HOST,
    betaHost: BETA_HOST,
    openedAt,
    now,
    isAdmin: me?.role === 'admin',
    path: `${location.pathname}${location.search}`,
  });
  if (gate.kind === 'redirect') {
    window.location.replace(gate.url);
    return <PixLoading />;
  }
  if (gate.kind === 'countdown') return <LaunchPage openedAt={openedAt} now={now} />;
  return <>{children}</>;
}

/** Écran de `play.pixpedia.fr` avant le lancement, aux couleurs de CONSOLE WARS. */
function LaunchPage({ openedAt, now }: { openedAt: string | null; now: Date }) {
  useEffect(() => {
    const root = document.documentElement;
    const before = root.dataset.uiTheme;
    root.dataset.uiTheme = 'console-wars';
    return () => {
      if (before) root.dataset.uiTheme = before;
      else delete root.dataset.uiTheme;
    };
  }, []);
  const parts = openedAt ? countdownParts(openedAt, now) : null;
  const units = parts
    ? ([
        ['jours', parts.days],
        ['heures', parts.hours],
        ['min', parts.minutes],
        ['s', parts.seconds],
      ] as const)
    : [];
  const launchLabel = openedAt
    ? new Date(openedAt).toLocaleString('fr-FR', {
        timeZone: 'Europe/Paris',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;
  return (
    <main className="launch" data-testid="launch-page">
      <header className="launch-head">
        <Logo size={3} />
        <p className="px-label launch-kicker">Saison 1 · CONSOLE WARS</p>
        <h1>Le jeu de cartes où chaque carte est un vrai jeu vidéo</h1>
      </header>
      {parts ? (
        <section className="panel launch-countdown" aria-label="Compte à rebours du lancement">
          <ol className="launch-units" role="timer" aria-live="off">
            {units.map(([label, v]) => (
              <li key={label}>
                <strong>{String(v).padStart(2, '0')}</strong>
                <span className="px-label">{label}</span>
              </li>
            ))}
          </ol>
          <p className="muted">Ouverture {launchLabel}, heure de Paris.</p>
        </section>
      ) : (
        <section className="panel launch-countdown">
          <p>Ouverture très bientôt : pré-inscris-toi pour être prévenu.</p>
        </section>
      )}
      <Preregistration embedded />
      {BETA_HOST && (
        <p className="launch-beta muted small">
          Déjà joueur de la bêta ? Ta collection t’attend sur{' '}
          <a href={`https://${BETA_HOST}/`}>{BETA_HOST}</a> jusqu’au lancement.
        </p>
      )}
    </main>
  );
}

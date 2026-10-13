import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { packsGained, remainingMs, retryDelayMs } from '@pixpedia/shared';
export { formatRemaining } from '@pixpedia/shared';
import { useSession } from './session';

interface PackClock {
  /** Temps avant le prochain pack (ms, à l'heure du serveur), `null` si stock plein. */
  remaining: number | null;
  /** Change à chaque arrivée de pack : relance la pulsation du compteur. */
  pulse: number;
}

const PackClockContext = createContext<PackClock>({ remaining: null, pulse: 0 });

/**
 * Décompte du prochain pack (spec §8.2). Le serveur reste la référence : à 0, on redemande le
 * stock (`/me`) au lieu d'ajouter un pack soi-même ; s'il n'est pas encore arrivé (horloge du
 * téléphone en avance), on réessaie après 2 s, 5 s puis toutes les 15 s. Au retour dans l'onglet,
 * on resynchronise. Un pack qui arrive fait pulser le compteur et affiche « +1 pack ».
 */
export function PackClockProvider({ children }: { children: ReactNode }) {
  const { me, refresh, clockOffset } = useSession();
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState<{ n: number; id: number } | null>(null);
  const [pulse, setPulse] = useState(0);
  const attempt = useRef(0);
  const previous = useRef<number | undefined>(undefined);

  const target = me?.nextPackAt ?? null;
  const remaining = target === null ? null : remainingMs(target, now, clockOffset);

  // Tic d'une seconde, seulement quand un pack est attendu.
  useEffect(() => {
    if (target === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);

  // Décompte fini : on redemande au serveur, avec des essais espacés tant que rien ne change.
  useEffect(() => {
    if (remaining !== 0) {
      attempt.current = 0;
      return;
    }
    const t = setTimeout(
      () => {
        attempt.current += 1;
        void refresh();
      },
      attempt.current === 0 ? 0 : retryDelayMs(attempt.current - 1),
    );
    return () => clearTimeout(t);
    // Chaque réponse du serveur (`me` change) programme l'essai suivant si le pack n'est pas arrivé.
  }, [remaining === 0, me, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // Onglet en arrière-plan puis retour : on resynchronise (plusieurs packs ont pu arriver).
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
        void refresh();
      }
    };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
    };
  }, [refresh]);

  // Packs arrivés depuis la dernière lecture du stock.
  const available = me?.packsAvailable;
  useEffect(() => {
    if (available === undefined) return;
    const gained = packsGained(previous.current, available);
    previous.current = available;
    if (gained <= 0) return;
    setPulse((p) => p + 1);
    setToast({ n: gained, id: Date.now() });
  }, [available]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <PackClockContext.Provider value={{ remaining, pulse }}>
      {children}
      {toast && (
        <div key={toast.id} className="pack-toast" role="status" data-testid="pack-toast">
          +{toast.n} pack{toast.n > 1 ? 's' : ''}
        </div>
      )}
    </PackClockContext.Provider>
  );
}

export const usePackClock = () => useContext(PackClockContext);

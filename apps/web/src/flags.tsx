import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { resolveFlags, type FeatureFlag, type FeatureFlags } from '@pixpedia/shared';
import { api } from './api';
import { useSession } from './session';

const FlagsContext = createContext<FeatureFlags>(resolveFlags([]));

/**
 * Drapeaux des lots (`GET /flags`), relus au changement de session, au retour sur l'onglet et
 * toutes les 5 minutes : un lot ouvert ou coupé dans le back-office apparaît sans redéployer.
 */
export function FlagsProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const [flags, setFlags] = useState<FeatureFlags>(() => resolveFlags([]));
  const userId = me?.id;

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<{ flags: FeatureFlags }>('/flags').then(
        (r) => alive && setFlags(r.flags),
        () => undefined,
      );
    void load();
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [userId]);

  return <FlagsContext.Provider value={flags}>{children}</FlagsContext.Provider>;
}

/**
 * Le lot est-il visible pour ce joueur ? Les admins voient les lots coupés (comme l'API les
 * laisse passer), pour les tester avant de les ouvrir aux joueurs.
 */
export function useFeature(flag: FeatureFlag): boolean {
  const flags = useContext(FlagsContext);
  const { me } = useSession();
  return flags[flag] || me?.role === 'admin';
}

/** Le lot est-il ouvert, sans le passe-droit des admins (outils que l'API coupe pour tous). */
export function useFlagOn(flag: FeatureFlag): boolean {
  return useContext(FlagsContext)[flag];
}

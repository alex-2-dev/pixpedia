import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { clockOffset as measureOffset } from '@pixpedia/shared';
import { ApiError, api, type Me } from './api';
import { disablePush } from './push';

interface Session {
  /** `undefined` pendant le chargement, `null` si déconnecté. */
  me: Me | null | undefined;
  refresh: () => Promise<void>;
  setMe: (me: Me | null) => void;
  logout: () => Promise<void>;
  /** Heure du serveur moins heure de l'appareil (ms), mesurée à chaque lecture de `/me`. */
  clockOffset: number;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [offset, setOffset] = useState(0);

  const refresh = useCallback(() => {
    const sentAt = Date.now();
    return api<Me>('/me').then(
      (next) => {
        setOffset(measureOffset(next.serverTime, sentAt, Date.now()));
        setMe(next);
      },
      (err: unknown) => {
        if (err instanceof ApiError && err.status === 401) setMe(null);
        else setMe((prev) => prev ?? null);
      },
    );
  }, []);

  const logout = useCallback(async () => {
    // Appareil partagé : plus de notifications pour un compte déconnecté.
    await disablePush().catch(() => undefined);
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setMe(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ me, refresh, setMe, logout, clockOffset: offset }),
    [me, refresh, logout, offset],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** Session si elle existe (composants partagés avec le dashboard admin, ex. Pix). */
export function useMaybeSession(): Session | null {
  return useContext(SessionContext);
}

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession hors de SessionProvider');
  return ctx;
}

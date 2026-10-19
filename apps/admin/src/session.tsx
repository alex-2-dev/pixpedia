import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { can, type Permission, type StaffRole } from '@pixpedia/shared';
import { api, setUnauthenticatedHandler } from './api';

export interface StaffMe {
  id: number;
  username: string;
  role: StaffRole;
  verified: boolean;
  needsEnroll: boolean;
  expiresAt: string;
  reauthUntil: string | null;
}

interface Session {
  /** `undefined` : chargement ; `null` : pas de session. */
  me: StaffMe | null | undefined;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
  can: (p: Permission) => boolean;
}

const SessionContext = createContext<Session | null>(null);

/** Session du dashboard (`/admin/auth/me`) : rôle, double authentification, expiration. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<StaffMe | null | undefined>(undefined);
  const reload = useCallback(async () => {
    setMe(await api<StaffMe>('/admin/auth/me').catch(() => null));
  }, []);
  useEffect(() => {
    void reload();
    // Session expirée pendant l'usage : retour à la connexion.
    setUnauthenticatedHandler(() => setMe(null));
    return () => setUnauthenticatedHandler(null);
  }, [reload]);
  const logout = useCallback(async () => {
    await api('/admin/auth/logout', { method: 'POST' }).catch(() => undefined);
    setMe(null);
  }, []);
  return (
    <SessionContext.Provider
      value={{
        me,
        reload,
        logout,
        can: (p) => !!me?.verified && can(me.role, p),
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession hors de SessionProvider');
  return ctx;
}

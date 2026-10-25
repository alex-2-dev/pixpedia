import { useCallback } from 'react';
import type { PixPrefs } from '@pixpedia/shared';
import { api } from '../api';
import { useSession } from '../session';

const COOKIE = 'pix_intro';

/** Présentation vue hors connexion : cookie d'un an (aucune donnée personnelle). */
export const introCookie = {
  seen: () => document.cookie.split('; ').some((c) => c === `${COOKIE}=1`),
  set: () => {
    document.cookie = `${COOKIE}=1; max-age=31536000; path=/; samesite=lax`;
  },
  clear: () => {
    document.cookie = `${COOKIE}=; max-age=0; path=/; samesite=lax`;
  },
};

/** Réglages de Pix du compte (`preferences.pix`) ; écrits en entier (`PATCH /me/preferences`). */
export function usePixPrefs() {
  const { me, setMe } = useSession();
  const prefs: PixPrefs = me?.preferences.pix ?? {};
  const update = useCallback(
    async (patch: Partial<PixPrefs>) => {
      if (!me) return;
      const pix = { ...(me.preferences.pix ?? {}), ...patch };
      for (const k of Object.keys(pix) as (keyof PixPrefs)[]) {
        if (pix[k] === undefined) delete pix[k];
      }
      setMe({ ...me, preferences: { ...me.preferences, pix } });
      await api('/me/preferences', { method: 'PATCH', body: { pix } }).catch(() => undefined);
    },
    [me, setMe],
  );
  return { prefs, update, signedIn: !!me };
}

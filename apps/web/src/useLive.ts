import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useSession } from './session';

/** Plus long délai accepté par `setTimeout` ; au-delà il partirait tout de suite. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * Lecture d'une adresse de l'API qui se tient à jour : relue au retour sur l'onglet, et à
 * l'heure (du serveur) que donne `nextAt` (prochain pack, remise à zéro du jour).
 * `path` à `null` : rien n'est lu. En cas d'échec, la dernière réponse reste affichée.
 */
export function useLive<T>(path: string | null, nextAt: (data: T) => string | null) {
  const { clockOffset } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const last = useRef(0);

  const reload = useCallback(() => {
    if (!path) return;
    const id = ++last.current;
    api<T>(path).then(
      (r) => {
        // Une réponse en retard n'écrase jamais une plus récente.
        if (id !== last.current) return;
        setData(r);
        setFailed(false);
      },
      () => id === last.current && setFailed(true),
    );
  }, [path]);

  useEffect(() => {
    reload();
    const onVisible = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      // Voulu : la réponse encore en route est ignorée.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      last.current++;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  const at = data ? nextAt(data) : null;
  useEffect(() => {
    if (!at) return;
    // 1 s de marge, et jamais moins de 5 s : pas de boucle si le serveur est un peu en retard.
    const delay = Date.parse(at) - (Date.now() + clockOffset) + 1000;
    const t = setTimeout(reload, Math.min(MAX_DELAY, Math.max(5000, delay)));
    return () => clearTimeout(t);
    // `data` : chaque réponse reprogramme la lecture suivante.
  }, [at, data, clockOffset, reload]);

  return { data, failed, reload };
}

/** La plus proche de plusieurs dates ISO (`null` ignorés). */
export const soonest = (dates: readonly (string | null | undefined)[]): string | null =>
  dates.filter((d): d is string => !!d).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;

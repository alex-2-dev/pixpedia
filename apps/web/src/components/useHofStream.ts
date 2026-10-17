import { useEffect, useState } from 'react';
import { useFeature } from '../flags';
import { useSession } from '../session';
import type { HofDrop } from './HofBanner';

const SHOW_MS = 8000;

/**
 * Annonces Hall of Fame en direct (lot 6) : flux SSE `/drops/stream`, une annonce à la fois
 * (8 s), les suivantes en file. Coupé hors connexion, lot fermé, ou pendant une ouverture.
 */
export function useHofStream(paused: boolean) {
  const { me } = useSession();
  const live = useFeature('FEATURE_TRADES');
  const [queue, setQueue] = useState<HofDrop[]>([]);
  const active = !!me && live;

  useEffect(() => {
    if (!active || typeof EventSource === 'undefined') return;
    const es = new EventSource(`${import.meta.env.BASE_URL}api/drops/stream`);
    es.addEventListener('hof', (e) => {
      try {
        const drop = JSON.parse((e as MessageEvent<string>).data) as HofDrop;
        setQueue((q) => (q.some((d) => d.id === drop.id) ? q : [...q, drop].slice(-5)));
      } catch {
        /* message illisible : ignoré */
      }
    });
    return () => es.close();
  }, [active]);

  const current = paused ? null : (queue[0] ?? null);
  useEffect(() => {
    if (!current) return;
    const t = setTimeout(() => setQueue((q) => q.slice(1)), SHOW_MS);
    return () => clearTimeout(t);
  }, [current]);

  return { drop: current, dismiss: () => setQueue((q) => q.slice(1)) };
}

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useSession } from '../session';

const KEY = 'pixpedia:achievements-seen';

interface ToastItem {
  kind: 'achievement' | 'season_packs';
  label: string;
  shards: number;
  source?: 'pass' | 'pixels';
}

/**
 * Toast « Succès débloqué » (retours D2) et « +1 pack de saison » (passe ou Pixels, retour #10) :
 * relit ce qui est arrivé depuis la dernière fois, toutes les 20 s et au retour sur l'onglet ;
 * chacun s'affiche 4 s.
 */
export function AchievementToast() {
  const { me } = useSession();
  const [queue, setQueue] = useState<ToastItem[]>([]);
  useEffect(() => {
    if (!me) return;
    const key = `${KEY}:${me.id}`;
    let since: string | null = null;
    try {
      since = localStorage.getItem(key);
    } catch {
      /* stockage indisponible : le serveur donne le point de départ */
    }
    let alive = true;
    const load = () =>
      api<{ items: ToastItem[]; cursor: string }>(
        `/achievements/recent${since ? `?since=${encodeURIComponent(since)}` : ''}`,
      ).then(
        (r) => {
          if (!alive) return;
          since = r.cursor;
          try {
            localStorage.setItem(key, since);
          } catch {
            /* rien */
          }
          if (r.items.length) setQueue((q) => [...q, ...r.items]);
        },
        () => undefined,
      );
    void load();
    const t = setInterval(() => void load(), 20_000);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [me]);
  useEffect(() => {
    if (!queue.length) return;
    const t = setTimeout(() => setQueue((q) => q.slice(1)), 4000);
    return () => clearTimeout(t);
  }, [queue]);
  const current = queue[0];
  if (!current) return null;
  if (current.kind === 'season_packs') {
    return (
      <div
        className="achievement-toast achievement-toast--pack"
        role="status"
        data-testid="season-pack-toast"
      >
        <span className="px-label">
          {current.source === 'pixels' ? 'Boutique Pixels' : 'Passe de combat'}
        </span>
        <strong>{current.label}</strong>
        <Link className="small" to="/saison">
          Ouvrir
        </Link>
      </div>
    );
  }
  return (
    <div className="achievement-toast" role="status" data-testid="achievement-toast">
      <span className="px-label">Succès débloqué</span>
      <strong>{current.label}</strong>
      {current.shards > 0 && <span className="small">+{current.shards} éclats</span>}
    </div>
  );
}

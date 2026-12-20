import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { packNoticeLine, packNoticeMessage, type PackNoticeItem } from '@pixpedia/shared';
import { api } from '../api';
import { useFeature } from '../flags';
import { syncPush } from '../push';
import { useSession } from '../session';

/**
 * Pop-up « des packs t'attendent » (20/12) : stock plein, pack de saison, pack VIP ou pack
 * d'événement. Relu chaque minute et au retour sur le jeu ; le serveur retient ce qui a déjà été
 * montré, donc un même pack n'apparaît qu'une fois. Jamais pendant un duel (ni une ouverture :
 * cet écran n'a pas le Layout).
 */
export function PackNotice() {
  const { me } = useSession();
  const on = useFeature('FEATURE_PACK_ALERTS');
  const { pathname } = useLocation();
  const busy = pathname.startsWith('/combat/duel/');
  const userId = me?.id;
  const [items, setItems] = useState<PackNoticeItem[]>([]);

  useEffect(() => {
    if (!on || !userId) return;
    void syncPush().catch(() => undefined);
  }, [on, userId]);

  useEffect(() => {
    if (!on || !userId || busy) return;
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      api<{ items: PackNoticeItem[]; fresh: boolean }>('/me/pack-notices').then(
        (r) => {
          if (!alive || !r.fresh) return;
          setItems(r.items);
          void api('/me/pack-notices/shown', {
            method: 'POST',
            body: { keys: r.items.map((i) => i.key) },
          }).catch(() => undefined);
        },
        () => undefined,
      );
    };
    load();
    const t = setInterval(load, 60_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, [on, userId, busy]);

  // Changement de compte : le pop-up de l'autre compte disparaît.
  const [shownFor, setShownFor] = useState(userId);
  if (shownFor !== userId) {
    setShownFor(userId);
    setItems([]);
  }

  const message = packNoticeMessage(items);
  if (!message || busy) return null;
  const close = () => setItems([]);
  return (
    <section
      className="pack-notice"
      role="status"
      aria-label="Packs à ouvrir"
      data-testid="pack-notice"
    >
      <button type="button" className="pack-notice-close" aria-label="Fermer" onClick={close}>
        ×
      </button>
      <strong>{message.title}</strong>
      {items.length === 1 ? (
        <>
          <span className="small">{message.body}</span>
          <Link className="btn btn-small" to={message.path} onClick={close}>
            Ouvrir
          </Link>
        </>
      ) : (
        <ul>
          {items.map((i) => (
            <li key={i.key}>
              <span>{packNoticeLine(i)}</span>
              <Link
                className="btn btn-small"
                to={i.path}
                onClick={close}
                aria-label={`Ouvrir : ${packNoticeLine(i)}`}
              >
                Ouvrir
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

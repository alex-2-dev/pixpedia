import { useCallback, useEffect, useState } from 'react';
import { SHOP_OFFER_KIND_LABELS, type BoundShopKind } from '@pixpedia/shared';
import { api, errorMessage } from '../../api';
import { useSession } from '../../session';
import { OfferPreview } from './OfferPreview';

interface BoundOffer {
  code: string;
  kind: BoundShopKind;
  name: string;
  price: number;
  owned: boolean;
  title?: string;
  ref?: string;
}

const KINDS: BoundShopKind[] = ['title', 'frame', 'background', 'avatar', 'card_back'];

/**
 * Rayon de la Boutique payé en éclats liés (15/12, `FEATURE_BOUND_SHOP`) : objets de profil
 * fixes, jamais de pack. Les éclats liés viennent du recyclage des cartes liées.
 */
export function BoundShopAisle() {
  const { refresh } = useSession();
  const [data, setData] = useState<{ boundShards: number; offers: BoundOffer[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    () => api<{ boundShards: number; offers: BoundOffer[] }>('/shop/bound').then(setData),
    [],
  );
  useEffect(() => {
    load().catch((err) => setError(errorMessage(err)));
  }, [load]);

  const buy = async (o: BoundOffer) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api(`/shop/bound/${o.code}`, { method: 'POST' });
      setNotice(`${o.name} : c’est à toi : retrouve-le dans ton profil.`);
      await Promise.all([load(), refresh()]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="shop-aisle" aria-labelledby="aisle-bound" data-testid="bound-shop">
      <h2 id="aisle-bound">
        Objets en éclats liés{' '}
        {data && (
          <span className="px-label muted" data-testid="bound-shop-balance">
            ◇ {data.boundShards}
          </span>
        )}
      </h2>
      <p className="muted small">
        Les éclats liés viennent du recyclage de tes cartes liées. Ils n’achètent jamais de pack :
        seulement ces objets de profil, gardés pour toujours.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="panel" role="status">
          {notice}
        </p>
      )}
      {data &&
        KINDS.filter((k) => data.offers.some((o) => o.kind === k)).map((k) => (
          <div key={k} className="octets-offer-group">
            <h3 className="octets-offer-kind">{SHOP_OFFER_KIND_LABELS[k]}</h3>
            <ul className="octets-offers">
              {data.offers
                .filter((o) => o.kind === k)
                .map((o) => (
                  <li key={o.code} className="panel" data-testid={`bound-offer-${o.code}`}>
                    <OfferPreview offer={o} />
                    {o.kind !== 'title' && <strong>{o.name}</strong>}
                    <span>◇ {o.price.toLocaleString('fr-FR')} éclats liés</span>
                    {o.owned ? (
                      <span className="px-label muted">Déjà à toi</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busy || data.boundShards < o.price}
                        onClick={() => void buy(o)}
                      >
                        Prendre
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
    </section>
  );
}

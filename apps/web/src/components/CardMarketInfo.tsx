import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type CardMarket } from '../api';
import { useFeature } from '../flags';

/** Fiche d'une carte : prix au marché, dernières ventes et exemplaires en circulation (§17.5). */
export function CardMarketInfo({ cardId, name }: { cardId: number; name: string }) {
  const market = useFeature('FEATURE_MARKET');
  const [info, setInfo] = useState<CardMarket | null>(null);
  useEffect(() => {
    if (!market) return;
    api<CardMarket>(`/market/card/${cardId}`).then(setInfo, () => undefined);
  }, [market, cardId]);
  if (!market || !info) return null;
  const last = info.sales.slice(0, 5);
  return (
    <section className="panel card-market" data-testid="card-market">
      <h2 className="px-label profile-section">Marché</h2>
      <p>
        {info.lowest !== null ? (
          <>
            {info.listed} en vente, à partir de <strong>{info.lowest} coins</strong>.{' '}
            <Link to={`/marche?q=${encodeURIComponent(name)}`}>Voir les annonces</Link>
          </>
        ) : (
          'Aucune annonce pour l’instant.'
        )}
      </p>
      {last.length > 0 && (
        <p className="muted small">
          Dernières ventes : {last.map((s) => `${s.price}`).join(' · ')} coins
        </p>
      )}
      <p className="muted small">{info.circulation} exemplaires en circulation.</p>
    </section>
  );
}

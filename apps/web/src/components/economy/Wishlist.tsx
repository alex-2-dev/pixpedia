import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CardView } from '@pixpedia/shared';
import { api } from '../../api';

interface WishlistResponse {
  shards: number;
  size: number;
  cards: (CardView & { forgeCost: number })[];
}

/**
 * Jauge de la liste de souhaits à l'accueil (spec §26.7) : « 4 200 / 6 000 éclats pour
 * Zelda BOTW », la carte la plus proche d'être fabriquée en premier.
 */
export function WishlistGauge() {
  const [data, setData] = useState<WishlistResponse | null>(null);
  useEffect(() => {
    api<WishlistResponse>('/wishlist').then(setData, () => setData(null));
  }, []);
  if (!data?.cards.length) return null;
  // La moins chère d'abord : c'est la plus proche d'être fabriquée.
  const sorted = [...data.cards].sort(
    (a, b) => a.forgeCost - b.forgeCost || a.name.localeCompare(b.name),
  );
  return (
    <section className="panel wishlist" aria-labelledby="wishlist-title" data-testid="wishlist">
      <h2 id="wishlist-title">Liste de souhaits</h2>
      <ul>
        {sorted.map((c) => {
          const ready = data.shards >= c.forgeCost;
          return (
            <li key={c.cardId}>
              <Link to={`/carte/${c.cardId}`} className="wishlist__name">
                {c.name}
              </Link>
              <div
                className={`mission__bar${ready ? ' is-ready' : ''}`}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={c.forgeCost}
                aria-valuenow={Math.min(data.shards, c.forgeCost)}
                aria-label={`Éclats pour ${c.name}`}
              >
                <span style={{ width: `${Math.min(100, (data.shards / c.forgeCost) * 100)}%` }} />
              </div>
              <span className="px-label muted">
                {ready
                  ? 'Prête à fabriquer'
                  : `${Math.min(data.shards, c.forgeCost).toLocaleString('fr-FR')} / ${c.forgeCost.toLocaleString('fr-FR')} éclats`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

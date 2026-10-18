import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api';
import { PlayerLink } from '../../components/community/PlayerLink';

interface Row {
  id: number;
  referrer: string;
  referee: string;
  reason: string | null;
  created_at: string;
}

/**
 * Parrainages à vérifier (§22.3) : plus de 3 filleuls inscrits depuis la même adresse. Une
 * adresse seule ne prouve rien (famille, colocation) : on regarde, puis on valide ou refuse.
 */
export function ReferralsTab() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ review: Row[] }>('/admin/referrals').then(
      (r) => setRows(r.review),
      (err) => setError(errorMessage(err)),
    );
  }, []);
  useEffect(load, [load]);
  const decide = (id: number, approve: boolean) =>
    api(`/admin/referrals/${id}`, { method: 'POST', body: { approve } }).then(load, (err) =>
      setError(errorMessage(err)),
    );
  return (
    <section className="panel" data-testid="admin-referrals">
      <h2>Parrainages à vérifier</h2>
      <p className="muted small">
        Filleuls inscrits depuis la même adresse qu’au moins 3 autres filleuls du même parrain. Même
        appareil que le parrain : refusé automatiquement.
      </p>
      {error && <p className="error">{error}</p>}
      {rows && !rows.length && <p className="muted">Rien à vérifier.</p>}
      <ul className="friend-list">
        {rows?.map((r) => (
          <li key={r.id}>
            <span>
              <PlayerLink username={r.referee} /> parrainé par <PlayerLink username={r.referrer} />
            </span>
            <span className="friend-actions">
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void decide(r.id, true)}
              >
                Valider
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void decide(r.id, false)}
              >
                Refuser
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

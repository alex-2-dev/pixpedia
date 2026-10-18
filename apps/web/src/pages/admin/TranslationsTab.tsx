import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api';
import { SearchField } from '../../components/ListControls';

interface Row {
  gameId: number;
  name: string;
  en: string | null;
  fr: string | null;
  source: string | null;
  needsReview: boolean;
}

/**
 * Traductions des descriptions (lot 9, §24.4) : anglais et français côte à côte, correction
 * manuelle (jamais écrasée ensuite par la traduction automatique), corrections à revoir.
 */
export function TranslationsTab() {
  const [q, setQ] = useState('');
  const [review, setReview] = useState(false);
  const [data, setData] = useState<{
    stats: { done: number; manual: number; review: number };
    games: Row[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const load = useCallback(() => {
    api<typeof data>(`/admin/translations?q=${encodeURIComponent(q)}&review=${review}`).then(
      setData,
      (err) => setError(errorMessage(err)),
    );
  }, [q, review]);
  useEffect(load, [load]);
  const save = (id: number, summary: string) =>
    api(`/admin/translations/${id}`, { method: 'PUT', body: { summary } }).then(
      () => {
        setSaved(id);
        load();
      },
      (err) => setError(errorMessage(err)),
    );
  return (
    <section className="panel" data-testid="admin-translations">
      <h2>Traductions</h2>
      {data && (
        <p className="muted small">
          {data.stats.done.toLocaleString('fr-FR')} descriptions en français · {data.stats.manual}{' '}
          corrigées à la main · {data.stats.review} à revoir (anglais changé depuis la correction)
        </p>
      )}
      <div className="friend-actions">
        <SearchField value={q} onChange={setQ} label="Chercher un jeu" />
        <label className="check">
          <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} /> À
          revoir seulement
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <ul className="planner-comms">
        {data?.games.map((g) => (
          <li key={g.gameId}>
            <strong>
              {g.name}{' '}
              <span className="px-label muted">
                {g.source === 'manual'
                  ? 'corrigée'
                  : g.source
                    ? 'automatique'
                    : 'pas encore traduite'}
                {g.needsReview && ' · à revoir'}
              </span>
            </strong>
            <p className="muted small">{g.en}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save(g.gameId, String(new FormData(e.currentTarget).get('fr')));
              }}
            >
              <textarea name="fr" defaultValue={g.fr ?? ''} rows={4} className="planner-json" />
              <button type="submit" className="btn btn-small">
                Enregistrer la correction
              </button>
              {saved === g.gameId && <span className="success small"> Enregistré.</span>}
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}

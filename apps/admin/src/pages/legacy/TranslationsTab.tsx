import { JobRequests } from '../../components/JobRequests';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api';
import { SearchField } from '@web/components/ListControls';

interface Row {
  gameId: number;
  name: string;
  en: string | null;
  fr: string | null;
  source: string | null;
  needsReview: boolean;
}

interface Progress {
  perMinute: number;
  running: boolean;
  lastAt: string | null;
  known: { done: number; total: number; eta: string | null };
  all: { done: number; total: number; eta: string | null };
}

const when = (s: string | null) =>
  s
    ? new Date(s).toLocaleString('fr-FR', {
        timeZone: 'Europe/Paris',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

function Bar({
  label,
  done,
  total,
  eta,
  testId,
}: {
  label: string;
  done: number;
  total: number;
  eta: string | null;
  testId: string;
}) {
  const pct = total ? (done / total) * 100 : 0;
  return (
    <div className="translate-bar" data-testid={testId}>
      <div className="trade-head">
        <strong>{label}</strong>
        <span className="px-label muted">
          {done.toLocaleString('fr-FR')} / {total.toLocaleString('fr-FR')} · {pct.toFixed(1)} %
        </span>
      </div>
      <div
        className="translate-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label={label}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className="muted small">
        {done >= total
          ? 'Terminé.'
          : eta
            ? `Fin estimée : ${when(eta)}`
            : 'En attente (job de nuit à 3 h).'}
      </span>
    </div>
  );
}

/** Avancement de la traduction : rafraîchi toutes les 15 s. */
function TranslationProgress() {
  const [p, setP] = useState<Progress | null>(null);
  useEffect(() => {
    const load = () => api<Progress>('/admin/translations/progress').then(setP, () => undefined);
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);
  if (!p) return null;
  return (
    <div className="panel translate-progress" data-testid="translate-progress">
      <p className="px-label muted">
        {p.running
          ? `Traduction en cours · ${Math.round(p.perMinute)} jeux par minute`
          : `À l’arrêt · dernière traduction : ${when(p.lastAt)}`}
      </p>
      <Bar
        label="Cette nuit : cartes tirées par les joueurs"
        done={p.known.done}
        total={p.known.total}
        eta={p.known.eta}
        testId="bar-known"
      />
      <Bar
        label="Le reste du catalogue"
        done={p.all.done}
        total={p.all.total}
        eta={p.all.eta}
        testId="bar-all"
      />
    </div>
  );
}

/**
 * Traductions des descriptions (lot 9, §24.4) : anglais et français côte à côte, correction
 * manuelle (jamais écrasée ensuite par la traduction automatique), corrections à revoir.
 */
/** Relance tout de suite le job de la nuit (cartes de la série, puis le reste du catalogue). */
function RunTranslations() {
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="panel" data-testid="translations-run">
      <div className="row-actions">
        <button
          type="button"
          className="btn btn-small admin-action"
          onClick={() =>
            api('/admin/translations/run', { method: 'POST' }).then(
              () => {
                setError(null);
                setReloadKey((k) => k + 1);
              },
              (err) => setError(errorMessage(err)),
            )
          }
        >
          Relancer les traductions maintenant
        </button>
        <span className="muted small">
          Même travail que la nuit : cartes de la série d’abord, puis le reste du catalogue.
        </span>
      </div>
      {error && <p className="error">{error}</p>}
      <JobRequests path="/admin/translations/runs" reloadKey={reloadKey} />
    </div>
  );
}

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
      <TranslationProgress />
      <RunTranslations />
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

import { useCallback, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  REPORT_REASON_LABELS,
  type CardView,
  type ModerationAction,
  type REPORT_REASONS,
} from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { useSession } from '../session';

type Tab = 'reports' | 'quarantine' | 'review' | 'log';
const TABS: [Tab, string][] = [
  ['reports', 'Signalements'],
  ['quarantine', 'Quarantaine'],
  ['review', 'Revue Boss et plus'],
  ['log', 'Journal'],
];
const ACTION_LABEL: Record<ModerationAction, string> = {
  approve: 'Valider',
  quarantine: 'Quarantaine',
  exclude: 'Exclure',
  hide_cover: 'Masquer la jaquette',
  show_cover: 'Remettre la jaquette',
  dismiss: 'Rejeter les signalements',
};

interface Summary {
  openReports: number;
  quarantine: number;
  review: { total: number; done: number };
}
interface ReportedGame {
  gameId: number;
  name: string;
  status: string;
  coverUrl: string | null;
  coverHidden: boolean;
  count: number;
  reports: {
    reason: (typeof REPORT_REASONS)[number];
    comment: string | null;
    username: string;
    createdAt: string;
  }[];
}
interface QuarantinedGame {
  gameId: number;
  name: string;
  reason: string | null;
  year: number | null;
  votes: number;
  coverUrl: string | null;
}
type ReviewCard = CardView & { verdict: 'ok' | 'problem' | null; discovered: boolean };
interface LogEntry {
  id: number;
  action: ModerationAction;
  game: string | null;
  admin: string;
  details: { reason: string | null; previousStatus: string } | null;
  createdAt: string;
}

const date = (s: string) =>
  new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Décision sur un jeu, avec une raison demandée pour l'exclusion (gardée dans la liste noire). */
function useDecide(onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const decide = async (gameId: number, action: ModerationAction) => {
    let reason: string | undefined;
    if (action === 'exclude') {
      const r = window.prompt('Raison de l’exclusion (gardée dans la liste noire) :');
      if (r === null) return;
      reason = r.trim() || undefined;
    }
    try {
      await api(`/admin/games/${gameId}/decision`, { method: 'POST', body: { action, reason } });
      setError(null);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return { decide, error };
}

/** Jaquette ; floutée tant qu'on ne la survole ou ne la touche pas (contenu à risque). */
function Cover({ url, name, blur = false }: { url: string | null; name: string; blur?: boolean }) {
  return url ? (
    <img
      className={`admin-cover${blur ? ' admin-cover-blur' : ''}`}
      src={url}
      alt={`Jaquette de ${name}`}
      loading="lazy"
      tabIndex={blur ? 0 : undefined}
    />
  ) : (
    <div className="admin-cover admin-cover-empty">Pas de jaquette</div>
  );
}

function Reports({ refresh }: { refresh: () => void }) {
  const [games, setGames] = useState<ReportedGame[] | null>(null);
  const load = useCallback(
    () => api<{ games: ReportedGame[] }>('/admin/reports').then((r) => setGames(r.games)),
    [],
  );
  useEffect(() => void load(), [load]);
  const { decide, error } = useDecide(() => {
    void load();
    refresh();
  });
  if (!games) return <p className="muted">Chargement…</p>;
  if (!games.length) return <p className="muted">Aucun signalement en attente.</p>;
  return (
    <>
      {error && <p className="error">{error}</p>}
      <ul className="admin-list">
        {games.map((g) => (
          <li key={g.gameId} className="panel admin-item" data-testid={`report-${g.gameId}`}>
            <Cover url={g.coverHidden ? null : g.coverUrl} name={g.name} blur />
            <div className="admin-body">
              <h3>
                {g.name}{' '}
                <span className="px-label muted">
                  {g.count} signalement{g.count > 1 ? 's' : ''} · {g.status}
                </span>
              </h3>
              <ul className="small">
                {g.reports.map((r, i) => (
                  <li key={i}>
                    <strong>{REPORT_REASON_LABELS[r.reason]}</strong> par {r.username} le{' '}
                    {date(r.createdAt)}
                    {r.comment ? ` : « ${r.comment} »` : ''}
                  </li>
                ))}
              </ul>
              <div className="admin-actions">
                {(['dismiss', 'hide_cover', 'quarantine', 'exclude'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`btn btn-small${a === 'exclude' ? ' btn-danger' : a === 'dismiss' ? ' btn-ghost' : ''}`}
                    onClick={() => void decide(g.gameId, a)}
                  >
                    {ACTION_LABEL[a]}
                  </button>
                ))}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Quarantine({ refresh }: { refresh: () => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; games: QuarantinedGame[] } | null>(null);
  const load = useCallback(
    () =>
      api<{ total: number; games: QuarantinedGame[] }>(`/admin/quarantine?page=${page}`).then(
        setData,
      ),
    [page],
  );
  useEffect(() => void load(), [load]);
  const { decide, error } = useDecide(() => {
    void load();
    refresh();
  });
  if (!data) return <p className="muted">Chargement…</p>;
  if (!data.total) return <p className="muted">Aucun jeu en quarantaine.</p>;
  return (
    <>
      <p className="muted small">
        {data.total} jeux, les plus connus d’abord. Valider remet le jeu dans le tirage (décision
        gardée aux réimports) ; exclure l’ajoute à la liste noire.
      </p>
      {error && <p className="error">{error}</p>}
      <ul className="admin-list">
        {data.games.map((g) => (
          <li key={g.gameId} className="panel admin-item" data-testid={`quarantine-${g.gameId}`}>
            <Cover url={g.coverUrl} name={g.name} blur />
            <div className="admin-body">
              <h3>
                {g.name} <span className="px-label muted">{g.year ?? ''}</span>
              </h3>
              <p className="px-label muted">
                {g.reason ?? 'raison inconnue'} · {g.votes} votes IGDB
              </p>
              <div className="admin-actions">
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => void decide(g.gameId, 'approve')}
                >
                  Valider
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  onClick={() => void decide(g.gameId, 'exclude')}
                >
                  Exclure
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <Pager page={page} total={data.total} size={30} onPage={setPage} />
    </>
  );
}

function Review({ summary, refresh }: { summary: Summary | null; refresh: () => void }) {
  const [cards, setCards] = useState<ReviewCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () => api<{ cards: ReviewCard[] }>('/admin/review?pageSize=24').then((r) => setCards(r.cards)),
    [],
  );
  useEffect(() => void load(), [load]);
  const verdict = async (cardId: number, v: 'ok' | 'problem') => {
    try {
      await api('/admin/review', { method: 'POST', body: { cardId, verdict: v } });
      setCards((c) => c?.filter((x) => x.cardId !== cardId) ?? null);
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <>
      {summary && (
        <p className="px-label" data-testid="review-progress">
          {summary.review.done} / {summary.review.total} cartes revues
        </p>
      )}
      <p className="muted small">
        Les cartes les plus vues avant l’ouverture (spec §4.4). « Problème » met le jeu en
        quarantaine.
      </p>
      {error && <p className="error">{error}</p>}
      {cards && cards.length === 0 && <p className="muted">Tout est revu, bravo.</p>}
      <ul className="card-grid admin-review" style={{ ['--card-w' as string]: '160px' }}>
        {cards?.map((c) => (
          <li key={c.cardId} className="card-cell admin-review-cell">
            <Card data={toCardData(c)} width={160} />
            <div className="admin-actions">
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void verdict(c.cardId, 'ok')}
              >
                OK
              </button>
              <button
                type="button"
                className="btn btn-small btn-danger"
                onClick={() => void verdict(c.cardId, 'problem')}
              >
                Problème
              </button>
            </div>
          </li>
        ))}
      </ul>
      {cards && cards.length === 0 && summary && summary.review.done < summary.review.total && (
        <button type="button" className="btn btn-ghost" onClick={() => void load()}>
          Cartes suivantes
        </button>
      )}
    </>
  );
}

function Log() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  useEffect(() => {
    void api<{ entries: LogEntry[] }>('/admin/log').then((r) => setEntries(r.entries));
  }, []);
  if (!entries) return <p className="muted">Chargement…</p>;
  if (!entries.length) return <p className="muted">Aucune action pour l’instant.</p>;
  return (
    <div className="table-scroll">
      <table className="admin-log">
        <thead>
          <tr>
            <th>Date</th>
            <th>Par</th>
            <th>Action</th>
            <th>Jeu</th>
            <th>Raison</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id}>
              <td>{date(e.createdAt)}</td>
              <td>{e.admin}</td>
              <td>{ACTION_LABEL[e.action] ?? e.action}</td>
              <td>{e.game ?? '—'}</td>
              <td>{e.details?.reason ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Pager({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (p: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pack-buttons">
      <button
        type="button"
        className="btn btn-ghost"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        ← Précédents
      </button>
      <span className="px-label muted">
        {page} / {last}
      </span>
      <button
        type="button"
        className="btn btn-ghost"
        disabled={page >= last}
        onClick={() => onPage(page + 1)}
      >
        Suivants →
      </button>
    </div>
  );
}

/** Back-office de modération (spec §4.4, phase 6) : admins seulement. */
export function Admin() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('onglet'))?.[0] ?? 'reports') as Tab;
  const [summary, setSummary] = useState<Summary | null>(null);
  const refresh = useCallback(() => {
    void api<Summary>('/admin/summary').then(setSummary, () => undefined);
  }, []);
  useEffect(() => {
    if (me?.role === 'admin') refresh();
  }, [me, refresh]);

  if (me === undefined) return <p className="muted center">Chargement…</p>;
  if (!me || me.role !== 'admin') return <Navigate to="/" replace />;

  const badge: Record<Tab, number | null> = {
    reports: summary?.openReports ?? null,
    quarantine: summary?.quarantine ?? null,
    review: summary ? summary.review.total - summary.review.done : null,
    log: null,
  };
  return (
    <section className="admin">
      <h1>Modération</h1>
      <nav className="tabs" aria-label="Back-office">
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            className={t === tab ? 'is-active' : ''}
            aria-pressed={t === tab}
            onClick={() => setParams({ onglet: t }, { replace: true })}
          >
            {label}
            {badge[t] ? <span className="tab-count">{badge[t]}</span> : null}
          </button>
        ))}
      </nav>
      {tab === 'reports' && <Reports refresh={refresh} />}
      {tab === 'quarantine' && <Quarantine refresh={refresh} />}
      {tab === 'review' && <Review summary={summary} refresh={refresh} />}
      {tab === 'log' && <Log />}
    </section>
  );
}

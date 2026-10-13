import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SET_TYPES } from '@pixpedia/shared';
import { api, errorMessage, type SetEntry, type SetsPage, type SetsSummary } from '../api';
import { ResetButton, SearchField, SortField } from '../components/ListControls';
import { Progress } from '../components/Progress';
import { useListState } from '../useListState';

const PAGE_SIZE = 50;
const SORTS = [
  ['progress', 'Les plus avancés'],
  ['size', 'Les plus grands'],
  ['name', 'Nom'],
] as const;

export function Sets() {
  const list = useListState('sets');
  const { state, value, update } = list;
  const type = value('type');
  const sort = value('sort');
  const [page, setPage] = useState(1);
  const [sets, setSets] = useState<SetEntry[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [summary, setSummary] = useState<SetsSummary['types']>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<SetsSummary>('/sets/summary').then(
      (r) => setSummary(r.types),
      () => setSummary([]),
    );
  }, []);

  const query = new URLSearchParams({
    type,
    sort,
    page: String(page),
    pageSize: String(PAGE_SIZE),
  });
  if (state.search) query.set('search', state.search);
  if (state.dir) query.set('dir', state.dir);
  const queryString = query.toString();
  // Nouveau type, tri ou recherche : retour à la première page.
  const filterKey = `${type}|${sort}|${state.dir}|${state.search}`;
  const [lastKey, setLastKey] = useState(filterKey);
  if (lastKey !== filterKey) {
    setLastKey(filterKey);
    setPage(1);
  }

  useEffect(() => {
    let cancelled = false;
    api<SetsPage>(`/sets?${queryString}`).then(
      (r) => {
        if (cancelled) return;
        setSets((prev) => (r.page === 1 ? r.sets : [...prev, ...r.sets]));
        setTotal(r.total);
        setError(null);
      },
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [queryString]);

  return (
    <section className="sets">
      <h1>Sets</h1>
      <p className="muted">
        Complète ta collection par plateforme, époque, genre, studio ou franchise. Une même carte
        compte dans tous ses sets.
      </p>

      <nav className="tabs" aria-label="Types de sets">
        {SET_TYPES.map((t) => {
          const s = summary.find((x) => x.type === t.type);
          return (
            <button
              key={t.type}
              type="button"
              className={t.type === type ? 'is-active' : ''}
              aria-pressed={t.type === type}
              onClick={() => update({ type: t.type, search: undefined })}
            >
              {t.label}
              {s && s.started > 0 && <span className="tab-count">{s.started}</span>}
            </button>
          );
        })}
      </nav>

      <div className="filters filters-2">
        <SearchField
          label="Rechercher un set"
          value={state.search ?? ''}
          onChange={(search) => update({ search: search || undefined })}
        />
        <SortField options={SORTS} sort={sort} dir={state.dir} onChange={(p) => update(p)} />
      </div>
      <div className="filters-chips">
        <ResetButton disabled={list.isDefault} onReset={list.reset} />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {total === 0 && <p className="muted">Aucun set ne correspond.</p>}

      <ul className="set-list">
        {sets.map((s) => (
          <li key={s.key}>
            <Link to={`/sets/${s.type}/${encodeURIComponent(s.key)}`} className="set-row">
              <span className="set-name">{s.name}</span>
              <Progress owned={s.owned} total={s.total} label={`Progression du set ${s.name}`} />
            </Link>
          </li>
        ))}
      </ul>

      {total !== null && sets.length < total && (
        <div className="center">
          <button type="button" className="btn btn-ghost" onClick={() => setPage((p) => p + 1)}>
            Afficher plus
          </button>
        </div>
      )}
    </section>
  );
}

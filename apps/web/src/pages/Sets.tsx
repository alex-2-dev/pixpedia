import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RARITIES, SET_TYPES, type Rarity, type SetType } from '@pixpedia/shared';
import { api, errorMessage, type SetEntry, type SetsPage, type SetsSummary } from '../api';
import { ResetButton, SearchField, SortField } from '../components/ListControls';
import { Progress } from '../components/Progress';
import { useListState } from '../useListState';
import { AdSlot } from '../ads/AdSlot';

const PAGE_SIZE = 50;
const SORTS = [
  ['progress', 'Les plus avancés'],
  ['size', 'Les plus grands'],
  ['name', 'Nom'],
] as const;

interface GameInSets {
  cardId: number;
  name: string;
  year: number | null;
  rarity: Rarity;
  sets: { type: SetType; key: string; name: string }[];
}

/** « Dans quels sets est ce jeu ? » : dès 2 caractères, sans accents ni casse. */
function GameSearch({ query }: { query: string }) {
  const [results, setResults] = useState<GameInSets[] | null>(null);
  useEffect(() => {
    if (query.length < 2) return;
    const ctrl = new AbortController();
    api<{ results: GameInSets[] }>(`/sets/search?q=${encodeURIComponent(query)}`, {
      signal: ctrl.signal,
    }).then(
      (r) => !ctrl.signal.aborted && setResults(r.results),
      () => !ctrl.signal.aborted && setResults([]),
    );
    return () => ctrl.abort();
  }, [query]);
  if (query.length < 2 || !results) return null;
  const typeLabel = (t: SetType) => SET_TYPES.find((x) => x.type === t)?.label ?? t;
  return (
    <div className="panel game-search" data-testid="game-search">
      {results.length === 0 && <p className="muted">Aucun jeu ne correspond.</p>}
      <ul>
        {results.map((g) => (
          <li key={g.cardId}>
            <Link to={`/carte/${g.cardId}`} className="game-search-name">
              {g.name}
            </Link>{' '}
            <span className="px-label muted">
              {[g.year, RARITIES[g.rarity].label].filter(Boolean).join(' · ')}
            </span>
            <div className="game-search-sets">
              {g.sets.map((s) => (
                <Link
                  key={`${s.type}/${s.key}`}
                  to={`/sets/${s.type}/${encodeURIComponent(s.key)}`}
                  className="chip-link"
                >
                  {typeLabel(s.type)} · {s.name}
                </Link>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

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

  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const loading = loadedQuery !== queryString;
  useEffect(() => {
    const ctrl = new AbortController();
    api<SetsPage>(`/sets?${queryString}`, { signal: ctrl.signal }).then(
      (r) => {
        if (ctrl.signal.aborted) return;
        setSets((prev) => (r.page === 1 ? r.sets : [...prev, ...r.sets]));
        setTotal(r.total);
        setError(null);
        setLoadedQuery(queryString);
      },
      (err) => !ctrl.signal.aborted && setError(errorMessage(err)),
    );
    return () => ctrl.abort();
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

      <div className="filters">
        <SearchField
          label="Dans quels sets est ce jeu ?"
          value={state.game ?? ''}
          onChange={(game) => update({ game: game || undefined })}
        />
      </div>
      <GameSearch query={state.game ?? ''} />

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

      <div className={`load-bar${loading ? ' is-on' : ''}`} aria-hidden="true" />
      {total === 0 && !loading && state.search && (
        <p className="muted">Aucun résultat pour « {state.search} ».</p>
      )}
      <ul className={`set-list${loading ? ' is-loading' : ''}`} aria-busy={loading}>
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
        <div className="load-more">
          <button type="button" className="btn btn-ghost" onClick={() => setPage((p) => p + 1)}>
            Afficher plus
          </button>
        </div>
      )}
      {loadedQuery !== null && <AdSlot place="sets" />}
    </section>
  );
}

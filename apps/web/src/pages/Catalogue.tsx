import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, encodeList, type CardView, type Rarity } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { CardLink } from '../components/CardLink';
import { ChipFilter, ResetButton, SearchField, SortField } from '../components/ListControls';
import { useGridCardWidth } from '../useCardWidth';
import { useListState } from '../useListState';
import { usePagesMemory } from '../useScrollRestoration';
import { AdSlot } from '../ads/AdSlot';

const PAGE_SIZE = 40;
const SORTS = [
  ['name', 'Nom'],
  ['rarity', 'Rareté'],
  ['year', 'Année de sortie'],
] as const;

interface CataloguePage {
  page: number;
  total: number;
  cards: (CardView & {
    discovered: boolean;
    /** Version Saison de la saison en cours, si la carte est dans son set. */
    alsoInSeason: { code: string; name: string; rarity: Rarity } | null;
  })[];
}

/**
 * Toutes les cartes de la série en cours. Une carte jamais obtenue garde le dos standard
 * (spec §24.4) ; sa fiche reste ouverte à tous, animation comprise.
 */
export function Catalogue() {
  const list = useListState('catalogue');
  const { state, value, update, ready } = list;
  const width = useGridCardWidth(160);
  const [cards, setCards] = useState<CataloguePage['cards']>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const pages = usePagesMemory();
  const pageTarget = pages.target;
  const [error, setError] = useState<string | null>(null);
  const filterQuery = encodeList('catalogue', state).toString();
  const currentQuery = `${filterQuery}&page=${page}`;
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const loading = loadedQuery !== currentQuery;
  const [lastFilters, setLastFilters] = useState(filterQuery);
  if (lastFilters !== filterQuery) {
    setLastFilters(filterQuery);
    setPage(1);
  }

  useEffect(() => {
    if (!ready) return;
    const ctrl = new AbortController();
    api<CataloguePage>(`/catalogue?${filterQuery}&page=${page}&pageSize=${PAGE_SIZE}`, {
      signal: ctrl.signal,
    }).then(
      (r) => {
        if (ctrl.signal.aborted) return;
        setCards((prev) => (r.page === 1 ? r.cards : [...prev, ...r.cards]));
        // Retour arrière : on recharge les pages qui étaient affichées.
        if (r.page < pageTarget && r.page * PAGE_SIZE < r.total) setPage(r.page + 1);
        setTotal(r.total);
        setError(null);
        setLoadedQuery(currentQuery);
      },
      (err) => {
        if (ctrl.signal.aborted) return;
        setError(errorMessage(err));
        setLoadedQuery(currentQuery);
      },
    );
    return () => ctrl.abort();
  }, [filterQuery, page, ready, pageTarget, currentQuery]);

  return (
    <section className="collection">
      <header className="collection-head">
        <h1>Catalogue</h1>
        {total !== null && <span className="px-label muted">{total} cartes</span>}
      </header>
      <div className="filters filters-2" role="search">
        <SearchField
          label="Rechercher un jeu"
          value={state.q ?? ''}
          onChange={(q) => update({ q: q || undefined })}
        />
        <SortField options={SORTS} sort={value('sort')} dir={state.dir} onChange={update} />
      </div>
      <div className="filters-chips">
        <ChipFilter
          label="Rareté"
          options={[...RARITY_KEYS].reverse().map((r) => ({
            value: r,
            label: RARITIES[r].label,
            color: RARITIES[r].color ?? '#FFD23F',
          }))}
          selected={state.rarity}
          onChange={(rarity) => update({ rarity })}
        />
        <ResetButton disabled={list.isDefault} onReset={list.reset} />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {total === 0 && !loading && (
        <p className="muted">
          {state.q ? `Aucun résultat pour « ${state.q} ».` : 'Aucune carte ne correspond.'}
        </p>
      )}
      <div className={`load-bar${loading ? ' is-on' : ''}`} aria-hidden="true" />
      <ul
        className={`card-grid${loading ? ' is-loading' : ''}`}
        aria-busy={loading}
        style={{ ['--card-w' as string]: `${width}px` }}
      >
        {cards.map((c) => (
          <li key={c.cardId} className="card-cell">
            <CardLink view={c} width={width} />
            {c.alsoInSeason && (
              <Link
                to={`/carte/${c.cardId}?version=${c.alsoInSeason.code}`}
                className="also-season px-label"
              >
                Aussi dans le set {c.alsoInSeason.name} en rareté{' '}
                {RARITIES[c.alsoInSeason.rarity].label}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {total !== null && cards.length < total && (
        <div className="load-more">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              pages.remember(page + 1);
              setPage(page + 1);
            }}
          >
            Afficher plus
          </button>
        </div>
      )}
      {/* Après la 1re page : la liste qui arrive ne pousse pas la pub (CLS). */}
      {loadedQuery !== null && <AdSlot place="catalogue" />}
    </section>
  );
}

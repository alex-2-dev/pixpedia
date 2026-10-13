import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, encodeList, type CardView } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { ChipFilter, ResetButton, SearchField, SortField } from '../components/ListControls';
import { useCardWidth } from '../useCardWidth';
import { useListState } from '../useListState';
import { usePagesMemory } from '../useScrollRestoration';

const PAGE_SIZE = 40;
const SORTS = [
  ['name', 'Nom'],
  ['rarity', 'Rareté'],
  ['year', 'Année de sortie'],
] as const;

interface CataloguePage {
  page: number;
  total: number;
  cards: (CardView & { discovered: boolean })[];
}

/**
 * Toutes les cartes de la série en cours. Une carte jamais obtenue garde le dos standard
 * (spec §24.4) ; sa fiche reste ouverte à tous, animation comprise.
 */
export function Catalogue() {
  const navigate = useNavigate();
  const list = useListState('catalogue');
  const { state, value, update, ready } = list;
  const width = useCardWidth(160, 2);
  const [cards, setCards] = useState<CataloguePage['cards']>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const pages = usePagesMemory();
  const pageTarget = pages.target;
  const [error, setError] = useState<string | null>(null);
  const filterQuery = encodeList('catalogue', state).toString();
  const [lastFilters, setLastFilters] = useState(filterQuery);
  if (lastFilters !== filterQuery) {
    setLastFilters(filterQuery);
    setPage(1);
  }

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    api<CataloguePage>(`/catalogue?${filterQuery}&page=${page}&pageSize=${PAGE_SIZE}`).then(
      (r) => {
        if (cancelled) return;
        setCards((prev) => (r.page === 1 ? r.cards : [...prev, ...r.cards]));
        // Retour arrière : on recharge les pages qui étaient affichées.
        if (r.page < pageTarget && r.page * PAGE_SIZE < r.total) setPage(r.page + 1);
        setTotal(r.total);
        setError(null);
      },
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [filterQuery, page, ready, pageTarget]);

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
      {total === 0 && <p className="muted">Aucune carte ne correspond.</p>}
      <ul className="card-grid" style={{ ['--card-w' as string]: `${width}px` }}>
        {cards.map((c) => (
          <li key={c.cardId} className="card-cell">
            <Card
              data={toCardData(c)}
              width={width}
              specialBack
              onActivate={() => navigate(`/carte/${c.cardId}`)}
            />
          </li>
        ))}
      </ul>
      {total !== null && cards.length < total && (
        <div className="center">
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
    </section>
  );
}

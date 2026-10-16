import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, SET_TYPES, encodeList } from '@pixpedia/shared';
import { api, errorMessage, type SetDetail as Detail } from '../api';
import { CardLink } from '../components/CardLink';
import { Silhouette } from '../card/Silhouette';
import { ChipFilter, ResetButton, SearchField, SortField } from '../components/ListControls';
import { Progress } from '../components/Progress';
import { useCardWidth } from '../useCardWidth';
import { useListState } from '../useListState';
import { usePagesMemory } from '../useScrollRestoration';

const PAGE_SIZE = 40;
const SORTS = [
  ['number', 'Numéro'],
  ['rarity', 'Rareté'],
  ['name', 'Nom'],
  ['year', 'Année de sortie'],
  ['owned', 'Possédées d’abord'],
  ['missing', 'Manquantes d’abord'],
] as const;
const SHOWS = [
  ['all', 'Toutes'],
  ['owned', 'Possédées'],
  ['missing', 'Manquantes'],
] as const;

/**
 * Détail d'un set : recherche par nom, tri, filtres de rareté et Possédées / Manquantes,
 * gardés dans l'URL et le profil. La progression reste celle du set entier. Les silhouettes
 * montrent déjà le nom du jeu manquant : la recherche porte sur toutes les cartes du set.
 */
export function SetDetail() {
  const { type, key } = useParams();
  const width = useCardWidth(160, 2);
  const list = useListState('setDetail');
  const { state, value, update, ready } = list;
  const [page, setPage] = useState(1);
  const pages = usePagesMemory();
  const pageTarget = pages.target;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [cards, setCards] = useState<Detail['cards']>([]);
  const [error, setError] = useState<string | null>(null);
  const filterQuery = encodeList('setDetail', state).toString();
  const [lastFilters, setLastFilters] = useState(filterQuery);
  if (lastFilters !== filterQuery) {
    setLastFilters(filterQuery);
    setPage(1);
  }

  const query = `/sets/${type}/${encodeURIComponent(key ?? '')}?${filterQuery}&page=${page}&pageSize=${PAGE_SIZE}`;
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const loading = loadedQuery !== query;
  useEffect(() => {
    if (!ready) return;
    const ctrl = new AbortController();
    api<Detail>(query, { signal: ctrl.signal }).then(
      (r) => {
        if (ctrl.signal.aborted) return;
        setDetail(r);
        setCards((prev) => (r.page === 1 ? r.cards : [...prev, ...r.cards]));
        if (r.page < pageTarget && r.page * PAGE_SIZE < r.matching) setPage(r.page + 1);
        setLoadedQuery(query);
      },
      (err) => !ctrl.signal.aborted && setError(errorMessage(err)),
    );
    return () => ctrl.abort();
  }, [query, ready, pageTarget]);

  if (error) {
    return (
      <section className="panel center">
        <p className="error">Set introuvable.</p>
        <Link to="/sets" className="btn">
          Retour aux sets
        </Link>
      </section>
    );
  }
  if (!detail) return <p className="muted center">Chargement…</p>;

  const typeLabel = SET_TYPES.find((t) => t.type === detail.type)?.label ?? '';
  const show = value('show');

  return (
    <section className="set-detail">
      <p className="px-label muted">
        <Link to={`/sets?type=${detail.type}`}>{typeLabel}</Link>
      </p>
      <h1>{detail.name}</h1>
      <Progress owned={detail.owned} total={detail.total} label="Progression du set" />

      <div className="filters filters-2" role="search">
        <SearchField
          label="Chercher une carte du set"
          value={state.q ?? ''}
          onChange={(q) => update({ q: q || undefined })}
        />
        <SortField options={SORTS} sort={value('sort')} dir={state.dir} onChange={update} />
      </div>
      <div className="filters-chips">
        <div className="segmented" role="group" aria-label="Cartes affichées">
          {SHOWS.map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={show === v}
              onClick={() => update({ show: v === 'all' ? undefined : v })}
            >
              {label}
            </button>
          ))}
        </div>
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
      <p className="px-label muted" data-testid="set-results">
        {detail.matching} résultat{detail.matching > 1 ? 's' : ''}
      </p>

      <div className={`load-bar${loading ? ' is-on' : ''}`} aria-hidden="true" />
      <ul
        className={`card-grid${loading ? ' is-loading' : ''}`}
        aria-busy={loading}
        style={{ ['--card-w' as string]: `${width}px` }}
      >
        {cards.map((c) => (
          <li key={c.cardId} className="card-cell">
            {c.owned ? <CardLink view={c} width={width} /> : <Silhouette card={c} width={width} />}
          </li>
        ))}
      </ul>
      {cards.length === 0 && !loading && (
        <p className="muted center">
          {state.q
            ? `Aucun résultat pour « ${state.q} ».`
            : state.rarity
              ? 'Aucune carte ne correspond.'
              : show === 'missing'
                ? 'Set complet, bravo !'
                : 'Aucune carte de ce set pour l’instant.'}
        </p>
      )}

      {cards.length < detail.matching && (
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
    </section>
  );
}

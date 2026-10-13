import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  FINISHES,
  FAMILY_KEYS,
  FAMILY_LABELS,
  RARITIES,
  PLATFORM_FAMILIES,
  PLATFORM_WHITELIST,
  RARITY_KEYS,
  encodeList,
  type Finish,
} from '@pixpedia/shared';
import { api, errorMessage, type RecycleResult, type CollectionPage, type OwnedCard } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { ChipFilter, ResetButton, SearchField, SortField } from '../components/ListControls';
import { useSession } from '../session';
import { useListState } from '../useListState';
import { useCardWidth } from '../useCardWidth';

const PAGE_SIZE = 40;

/** Bandeau de recyclage : tous les doublons libres en éclats, en un clic (spec §5.6). */
function Duplicates({ onRecycled }: { onRecycled: () => void }) {
  const { refresh } = useSession();
  const [info, setInfo] = useState<{ copies: number; shards: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    api<{ copies: number; shards: number }>('/collection/duplicates').then(setInfo, () =>
      setInfo(null),
    );
  }, [version]);

  if (!info || (info.copies === 0 && !message)) return null;
  const recycleAll = async () => {
    setPending(true);
    try {
      const r = await api<RecycleResult>('/cards/recycle-duplicates', { method: 'POST' });
      setMessage(`${r.copies} doublons recyclés : +${r.shardsGained} éclats.`);
      await refresh();
      onRecycled();
      setVersion((v) => v + 1);
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="panel duplicates" aria-live="polite">
      {info.copies > 0 ? (
        <>
          <p>
            <strong>{info.copies}</strong> doublon{info.copies > 1 ? 's' : ''} recyclable
            {info.copies > 1 ? 's' : ''} contre <strong>{info.shards}</strong> éclats. Un exemplaire
            de chaque carte est toujours gardé.
          </p>
          <button type="button" className="btn btn-small" disabled={pending} onClick={recycleAll}>
            Recycler les doublons
          </button>
        </>
      ) : (
        <p>{message}</p>
      )}
    </div>
  );
}

const FINISH_LABEL: Record<Finish, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  arena: 'Édition Arène',
};

const SORTS = [
  ['recent', 'Plus récentes'],
  ['rarity', 'Rareté'],
  ['name', 'Nom'],
  ['year', 'Année de sortie'],
  ['copies', "Nombre d'exemplaires"],
] as const;

/** Plateformes de la liste blanche, groupées par famille (Nintendo, PlayStation…). */
const PLATFORM_GROUPS = PLATFORM_FAMILIES.map((family) => ({
  family,
  slugs: [...PLATFORM_WHITELIST].filter(([, f]) => f === family).map(([slug]) => slug),
}));

export function Collection() {
  const navigate = useNavigate();
  const { refresh } = useSession();
  const list = useListState('codex');
  const { state, value, update, ready } = list;
  const width = useCardWidth(180, 2);
  const [cards, setCards] = useState<OwnedCard[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  /** Requête dont le résultat est affiché : le chargement en découle, sans état en plus. */
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const filterQuery = encodeList('codex', state).toString();
  const currentQuery = `${filterQuery}&page=${page}&pageSize=${PAGE_SIZE}&v=${version}`;
  const loading = loadedQuery !== currentQuery;

  // Nouveaux filtres : on repart de la première page.
  const [lastFilters, setLastFilters] = useState(filterQuery);
  if (lastFilters !== filterQuery) {
    setLastFilters(filterQuery);
    setPage(1);
  }

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    api<CollectionPage>(`/collection?${currentQuery}`)
      .then((r) => {
        if (cancelled) return;
        setCards((prev) => (r.page === 1 ? r.cards : [...prev, ...r.cards]));
        setTotal(r.total);
        setError(null);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoadedQuery(currentQuery));
    return () => {
      cancelled = true;
    };
  }, [currentQuery, ready]);

  const filtered = Boolean(
    state.rarity || state.family || state.finish || state.platform || state.dupes || state.search,
  );

  return (
    <section className="collection">
      <header className="collection-head">
        <h1>Codex</h1>
        {total !== null && <span className="px-label muted">{total} cartes</span>}
      </header>

      <Duplicates
        onRecycled={() => {
          void refresh();
          setVersion((v) => v + 1);
        }}
      />

      <div className="filters" role="search">
        <SearchField
          label="Rechercher un jeu"
          value={state.search ?? ''}
          onChange={(search) => update({ search: search || undefined })}
        />
        <SortField
          options={SORTS}
          sort={value('sort')}
          dir={state.dir}
          onChange={(patch) => update(patch)}
        />
        <select
          aria-label="Plateforme"
          value={state.platform?.[0] ?? ''}
          onChange={(e) => update({ platform: e.target.value ? [e.target.value] : undefined })}
        >
          <option value="">Toutes les plateformes</option>
          {PLATFORM_GROUPS.map((g) => (
            <optgroup key={g.family} label={g.family.toUpperCase()}>
              {g.slugs.map((slug) => (
                <option key={slug} value={slug}>
                  {slug.toUpperCase()}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            checked={state.dupes ?? false}
            onChange={(e) => update({ dupes: e.target.checked || undefined })}
          />
          Doublons seulement
        </label>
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
        <ChipFilter
          label="Finition"
          options={FINISHES.map((f) => ({ value: f, label: FINISH_LABEL[f] }))}
          selected={state.finish}
          onChange={(finish) => update({ finish })}
        />
        <ChipFilter
          label="Famille"
          options={FAMILY_KEYS.map((f) => ({ value: f, label: FAMILY_LABELS[f] }))}
          selected={state.family}
          onChange={(family) => update({ family })}
        />
        <ResetButton disabled={list.isDefault} onReset={list.reset} />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {total === 0 && !loading && (
        <div className="panel center">
          <p className="muted">
            {filtered
              ? 'Aucune carte ne correspond à ces filtres.'
              : 'Ton codex est vide pour l’instant.'}
          </p>
          <Link to="/" className="btn">
            Ouvrir un pack
          </Link>
        </div>
      )}

      <ul className="card-grid" style={{ ['--card-w' as string]: `${width}px` }}>
        {cards.map((c) => (
          <li key={c.copyId} className="card-cell">
            <Card
              data={toCardData(c)}
              width={width}
              specialBack
              onActivate={() => navigate(`/carte/${c.cardId}`)}
            />
            {c.quantity > 1 && <span className="qty px-label">×{c.quantity}</span>}
          </li>
        ))}
      </ul>

      {total !== null && cards.length < total && (
        <div className="center">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={loading}
            onClick={() => setPage((p) => p + 1)}
          >
            {loading ? 'Chargement…' : 'Afficher plus'}
          </button>
        </div>
      )}
    </section>
  );
}

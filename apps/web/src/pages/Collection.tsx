import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  COPY_EDITIONS,
  EDITION_LABELS,
  FAMILY_KEYS,
  FAMILY_LABELS,
  RARITIES,
  PLATFORM_FAMILIES,
  PLATFORM_WHITELIST,
  RARITY_KEYS,
  encodeList,
} from '@pixpedia/shared';
import {
  api,
  errorMessage,
  type CollectionPage,
  type DuplicatesResponse,
  type OwnedCard,
} from '../api';
import { CardLink } from '../components/CardLink';
import { EditionCard, editionsTooltip, useEditionPicker } from '../components/EditionCard';
import { ViewSwitch } from '../components/ViewSwitch';
import { shardsLabel } from '../components/CopyActions';
import { ChipFilter, ResetButton, SearchField, SortField } from '../components/ListControls';
import { useListState } from '../useListState';
import { CollectionNav } from './Albums';
import { usePagesMemory } from '../useScrollRestoration';
import { useGridCardWidth } from '../useCardWidth';
import { AdSlot } from '../ads/AdSlot';

const PAGE_SIZE = 40;

/** En haut du Codex : « X doublons · Y éclats possibles », et lien vers l'écran des doublons. */
function DuplicatesSummary() {
  const [info, setInfo] = useState<DuplicatesResponse | null>(null);
  useEffect(() => {
    api<DuplicatesResponse>('/collection/duplicates').then(setInfo, () => setInfo(null));
  }, []);
  if (!info || info.copies === 0) return null;
  return (
    <div className="panel duplicates" data-testid="duplicates-summary">
      <p>
        <strong>{info.copies}</strong> doublon{info.copies > 1 ? 's' : ''} ·{' '}
        <strong>{info.shards}</strong> éclats possibles
        {info.boundShards > 0 ? ` · ${shardsLabel(info.boundShards, true)}` : ''}
      </p>
      <Link to="/codex/doublons" className="btn btn-small">
        Gérer les doublons
      </Link>
    </div>
  );
}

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

/** La carte est aussi dans un album de saison du joueur : lien vers sa version Saison. */
function AlsoInAlbum({ card }: { card: OwnedCard }) {
  const code = card.alsoInSeasons?.[0];
  if (!code) return null;
  return (
    <Link
      to={`/carte/${card.cardId}?version=${code}`}
      className="also-season px-label"
      data-testid="also-in-album"
    >
      Aussi dans l’album {card.alsoInSeasons.join(', ')}
    </Link>
  );
}

export function Collection() {
  const list = useListState('codex');
  const { state, value, update, ready } = list;
  const width = useGridCardWidth(180);
  const [cards, setCards] = useState<OwnedCard[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [tiles, setTiles] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const pages = usePagesMemory();
  const pageTarget = pages.target;
  const [error, setError] = useState<string | null>(null);
  /** Requête dont le résultat est affiché : le chargement en découle, sans état en plus. */
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const filterQuery = encodeList('codex', state).toString();
  const currentQuery = `${filterQuery}&page=${page}&pageSize=${PAGE_SIZE}`;
  const loading = loadedQuery !== currentQuery;

  // Nouveaux filtres : on repart de la première page.
  const [lastFilters, setLastFilters] = useState(filterQuery);
  if (lastFilters !== filterQuery) {
    setLastFilters(filterQuery);
    setPage(1);
  }

  useEffect(() => {
    if (!ready) return;
    const ctrl = new AbortController();
    api<CollectionPage>(`/collection?${currentQuery}`, { signal: ctrl.signal })
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setCards((prev) => (r.page === 1 ? r.cards : [...prev, ...r.cards]));
        // Retour arrière : on recharge les pages qui étaient affichées.
        if (r.page < pageTarget && r.page * PAGE_SIZE < r.tiles) setPage(r.page + 1);
        setTotal(r.total);
        setTiles(r.tiles);
        setError(null);
      })
      .catch((err) => !ctrl.signal.aborted && setError(errorMessage(err)))
      .finally(() => !ctrl.signal.aborted && setLoadedQuery(currentQuery));
    return () => ctrl.abort();
  }, [currentQuery, ready, pageTarget]);

  const view = value('view');
  // Choix d'édition (mode compact) : enregistré par jeu, côté serveur.
  const pick = useEditionPicker();

  const filtered = Boolean(
    state.rarity || state.family || state.finish || state.platform || state.dupes || state.search,
  );

  return (
    <section className="collection">
      <header className="collection-head">
        <h1>Codex</h1>
        {total !== null && <span className="px-label muted">{total} cartes</span>}
      </header>
      <CollectionNav />

      <DuplicatesSummary />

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
        <ViewSwitch
          view={view}
          onChange={(v) => update({ view: v === 'compact' ? undefined : v })}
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
          label="Finition / Édition"
          // Les cartes de saison sont dans leur album, pas dans le classeur.
          options={COPY_EDITIONS.filter((f) => f !== 'season').map((f) => ({
            value: f,
            label: EDITION_LABELS[f],
          }))}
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
            {state.search
              ? `Aucun résultat pour « ${state.search} ».`
              : filtered
                ? 'Aucune carte ne correspond à ces filtres.'
                : 'Ton codex est vide pour l’instant.'}
          </p>
          <Link to="/" className="btn">
            Ouvrir un pack
          </Link>
        </div>
      )}

      <div className={`load-bar${loading ? ' is-on' : ''}`} aria-hidden="true" />
      <ul
        className={`card-grid${loading ? ' is-loading' : ''}`}
        aria-busy={loading}
        data-testid="codex-grid"
        style={{ ['--card-w' as string]: `${width}px` }}
      >
        {cards.map((c) =>
          view === 'compact' ? (
            <li key={`c${c.cardId}`} className="card-cell">
              <EditionCard tile={c} width={width} onPick={pick} />
              <AlsoInAlbum card={c} />
            </li>
          ) : (
            // Mode complet : une vignette par édition, les éditions d'un jeu côte à côte.
            <li key={`f${c.copyId}`} className="card-cell" data-edition={c.copyEdition}>
              <CardLink view={c} width={width} />
              <div className="edition-meta px-label">
                <span className={`edition-badge edition-badge--${c.copyEdition}`}>
                  {EDITION_LABELS[c.copyEdition]}
                </span>
                {c.quantity > 1 && (
                  <span className="qty" title={editionsTooltip(c.editions)}>
                    ×{c.quantity}
                  </span>
                )}
              </div>
              <AlsoInAlbum card={c} />
            </li>
          ),
        )}
      </ul>

      {tiles !== null && cards.length < tiles && (
        <div className="load-more">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={loading}
            onClick={() => {
              pages.remember(page + 1);
              setPage(page + 1);
            }}
          >
            {loading ? 'Chargement…' : 'Afficher plus'}
          </button>
        </div>
      )}
      <AdSlot place="codex" />
    </section>
  );
}

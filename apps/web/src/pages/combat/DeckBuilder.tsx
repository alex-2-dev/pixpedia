import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  DUEL_COST_MAX,
  FAMILY_KEYS,
  FAMILY_LABELS,
  RARITIES,
  RARITY_KEYS,
  budgetMessage,
  cardBlockReason,
  deckBudget,
  type DuelRules,
  type Family,
  type Rarity,
} from '@pixpedia/shared';
import { ChipFilter } from '../../components/ListControls';
import { ApiError, api, errorMessage } from '../../api';
import { DuelTile } from './DuelTile';
import type { DuelCollectionCard, DuelHub } from './types';

const PAGE = 60;

/** Recherche sans accents ni casse, mot par mot (comme le catalogue). */
const fold = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const nameMatchesText = (name: string, query: string) => {
  const n = fold(name);
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => n.includes(w));
};

/**
 * Constructeur de deck (§23.0) : cartes de la collection classique avec leur coût de duel,
 * compteur 15 cartes et budget 40 en direct, jauge et aide « il te reste X pour Y cartes » ; toute
 * la collection (coût croissant, filtres coût, rareté, famille, recherche) ; cartes qui ne rentrent
 * plus grisées avec la raison. Enregistré seulement s'il est réglementaire.
 */
export function DeckBuilder() {
  const { id } = useParams();
  const editing = id && id !== 'nouveau' ? Number(id) : null;
  const navigate = useNavigate();
  const [rules, setRules] = useState<DuelRules | null>(null);
  const [cards, setCards] = useState<DuelCollectionCard[] | null>(null);
  const [name, setName] = useState('Mon deck');
  const [picked, setPicked] = useState<Map<number, number>>(new Map());
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState<Family | ''>('');
  const [costFilter, setCostFilter] = useState<string[]>([]);
  const [rarityFilter, setRarityFilter] = useState<Rarity[]>([]);
  // Toute la collection est accessible : 60 cartes à la fois, « Voir plus » pour la suite.
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<DuelHub>('/duel').then(
      (h) => setRules(h.rules),
      (e) => setError(errorMessage(e)),
    );
    api<{ cards: DuelCollectionCard[] }>('/duel/cards').then(
      (r) => setCards(r.cards),
      (e) => setError(errorMessage(e)),
    );
    if (editing) {
      api<{ name: string; cards: { cardId: number; count: number }[] }>(
        `/duel/decks/${editing}`,
      ).then(
        (d) => {
          setName(d.name);
          setPicked(new Map(d.cards.map((c) => [c.cardId, c.count])));
        },
        (e) => setError(errorMessage(e)),
      );
    }
  }, [editing]);

  const byId = useMemo(() => new Map((cards ?? []).map((c) => [c.cardId, c])), [cards]);
  const count = [...picked.values()].reduce((a, b) => a + b, 0);
  const cost = [...picked].reduce((a, [cid, n]) => a + (byId.get(cid)?.cost ?? 0) * n, 0);
  const shown = useMemo(
    () =>
      (cards ?? [])
        .filter((c) => !family || c.family === family)
        .filter((c) => !search || nameMatchesText(c.view.name, search))
        .filter((c) => !costFilter.length || costFilter.includes(String(c.cost)))
        .filter((c) => !rarityFilter.length || rarityFilter.includes(c.rarity))
        // Coût croissant par défaut : les cartes qui rentrent dans le budget d'abord.
        .sort((a, b) => a.cost - b.cost || a.view.name.localeCompare(b.view.name)),
    [cards, family, search, costFilter, rarityFilter],
  );
  if (!rules || !cards) {
    return error ? (
      <p className="error center">{error}</p>
    ) : (
      <p className="muted center">Chargement…</p>
    );
  }
  const maxOf = (c: DuelCollectionCard) => Math.min(rules.maxCopies, c.quantity);
  const add = (c: DuelCollectionCard) => {
    const n = picked.get(c.cardId) ?? 0;
    if (n >= maxOf(c) || count >= rules.deckSize) return;
    setPicked(new Map(picked).set(c.cardId, n + 1));
  };
  const remove = (cardId: number) => {
    const next = new Map(picked);
    const n = (next.get(cardId) ?? 0) - 1;
    if (n <= 0) next.delete(cardId);
    else next.set(cardId, n);
    setPicked(next);
  };
  const budget = deckBudget({ count, cost, deckSize: rules.deckSize, budget: rules.deckBudget });
  // Coût le plus bas encore disponible : de quoi garder assez pour finir le deck.
  const minCost = Math.min(
    DUEL_COST_MAX,
    ...cards.filter((c) => (picked.get(c.cardId) ?? 0) < maxOf(c)).map((c) => c.cost),
  );
  const valid = budget.valid && name.trim();
  const save = async () => {
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        cards: [...picked].map(([cardId, n]) => ({ cardId, count: n })),
      };
      if (editing) await api(`/duel/decks/${editing}`, { method: 'PUT', body });
      else await api('/duel/decks', { method: 'POST', body });
      navigate('/combat');
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'deck_invalid'
          ? `Deck à corriger : ${(err.body.issues as string[]).join(', ')}.`
          : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  };
  const remove_ = async () => {
    if (!editing || !window.confirm(`Supprimer le deck « ${name} » ?`)) return;
    await api(`/duel/decks/${editing}`, { method: 'DELETE' });
    navigate('/combat');
  };

  return (
    <section className="deck-builder" data-testid="deck-builder">
      <header className="collection-head">
        <h1>{editing ? 'Modifier le deck' : 'Nouveau deck'}</h1>
        <Link to="/combat" className="btn-link">
          ← Combat
        </Link>
      </header>
      <div className="deck-summary panel" data-testid="deck-summary">
        <label>
          <span className="px-label muted">Nom</span>
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
        <span className={`deck-count px-label${count === rules.deckSize ? ' is-ok' : ''}`}>
          {count} / {rules.deckSize} cartes
        </span>
        <span className={`deck-count px-label${cost > rules.deckBudget ? ' is-over' : ''}`}>
          Coût {cost} / {rules.deckBudget}
        </span>
        <div className="deck-budget" data-testid="deck-budget">
          <div
            className={`mission__bar${budget.valid ? ' is-ready' : ''}`}
            role="progressbar"
            aria-label="Budget du deck"
            aria-valuemin={0}
            aria-valuemax={rules.deckBudget}
            aria-valuenow={Math.min(cost, rules.deckBudget)}
          >
            <span style={{ width: `${Math.min(100, (cost / rules.deckBudget) * 100)}%` }} />
          </div>
          <p className="muted small">{budgetMessage(budget)}</p>
        </div>
        <button type="button" className="btn" disabled={!valid || busy} onClick={() => void save()}>
          Enregistrer
        </button>
        {editing && (
          <button type="button" className="btn-link danger" onClick={() => void remove_()}>
            Supprimer
          </button>
        )}
        {error && <p className="error">{error}</p>}
      </div>

      {picked.size > 0 && (
        <section>
          <h2 className="px-label">Dans le deck</h2>
          <ul className="deck-picked" data-testid="deck-picked">
            {[...picked].map(([cid, n]) => {
              const c = byId.get(cid);
              if (!c) return null;
              return (
                <li key={cid}>
                  <button
                    type="button"
                    className="deck-chip"
                    onClick={() => remove(cid)}
                    aria-label={`Retirer ${c.view.name}`}
                  >
                    <span className="dt-cost">{c.cost}</span>
                    {c.view.name}
                    {n > 1 && <strong> ×{n}</strong>}
                    <span aria-hidden="true"> ✕</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="filters-chips">
        <ChipFilter
          label="Coût"
          options={Array.from({ length: DUEL_COST_MAX }, (_, i) => ({
            value: String(i + 1),
            label: String(i + 1),
          }))}
          selected={costFilter}
          onChange={(v) => (setCostFilter(v), setLimit(PAGE))}
        />
        <ChipFilter
          label="Rareté"
          options={RARITY_KEYS.map((r) => ({
            value: r,
            label: RARITIES[r].label,
            color: RARITIES[r].color ?? '#FFD23F',
          }))}
          selected={rarityFilter}
          onChange={(v) => (setRarityFilter(v), setLimit(PAGE))}
        />
      </div>
      <div className="filters">
        <input
          type="search"
          placeholder="Rechercher une carte"
          aria-label="Rechercher une carte"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Famille"
          value={family}
          onChange={(e) => setFamily(e.target.value as Family | '')}
        >
          <option value="">Toutes les familles</option>
          {FAMILY_KEYS.map((f) => (
            <option key={f} value={f}>
              {FAMILY_LABELS[f]}
            </option>
          ))}
        </select>
      </div>
      {!cards.length && (
        <p className="muted">Ta collection est vide : ouvre des packs pour construire un deck.</p>
      )}
      <ul className="deck-pool" data-testid="deck-pool">
        {shown.slice(0, limit).map((c) => {
          const n = picked.get(c.cardId) ?? 0;
          const blocked = n >= maxOf(c) ? null : cardBlockReason(c.cost, budget, minCost);
          return (
            <li key={c.cardId}>
              <DuelTile
                card={c}
                name={c.view.name}
                cover={c.view.coverUrl}
                size="list"
                selected={n > 0}
                disabled={n >= maxOf(c)}
                blocked={blocked}
                onSelect={() => add(c)}
              />
              {n > 0 && <span className="deck-badge px-label">×{n}</span>}
            </li>
          );
        })}
      </ul>
      <p className="muted small center">
        {Math.min(limit, shown.length)} / {shown.length} carte{shown.length > 1 ? 's' : ''}
      </p>
      {shown.length > limit && (
        <button
          type="button"
          className="btn btn-ghost deck-more"
          onClick={() => setLimit((l) => l + PAGE)}
          data-testid="deck-more"
        >
          Voir plus de cartes
        </button>
      )}
    </section>
  );
}

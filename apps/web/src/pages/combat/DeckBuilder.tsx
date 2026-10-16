import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FAMILY_KEYS, FAMILY_LABELS, type DuelRules, type Family } from '@pixpedia/shared';
import { ApiError, api, errorMessage } from '../../api';
import { DuelTile } from './DuelTile';
import type { DuelCollectionCard, DuelHub } from './types';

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
 * compteur 15 cartes et budget 40 en direct ; enregistré seulement s'il est réglementaire.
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
        .sort((a, b) => b.cost - a.cost || a.view.name.localeCompare(b.view.name)),
    [cards, family, search],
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
  const valid = count === rules.deckSize && cost <= rules.deckBudget && name.trim();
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
        {shown.slice(0, 200).map((c) => {
          const n = picked.get(c.cardId) ?? 0;
          return (
            <li key={c.cardId}>
              <DuelTile
                card={c}
                name={c.view.name}
                cover={c.view.coverUrl}
                size="list"
                selected={n > 0}
                disabled={n >= maxOf(c) || count >= rules.deckSize}
                onSelect={() => add(c)}
              />
              {n > 0 && <span className="deck-badge px-label">×{n}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

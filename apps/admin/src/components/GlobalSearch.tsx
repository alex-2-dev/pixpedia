import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';

export interface SearchHit {
  kind: 'player' | 'card' | 'season' | 'event' | 'invite';
  label: string;
  detail: string;
  /** Page du dashboard à ouvrir. */
  to: string;
}

const KIND_LABEL: Record<SearchHit['kind'], string> = {
  player: 'Joueur',
  card: 'Carte',
  season: 'Saison',
  event: 'Événement',
  invite: 'Code bêta',
};

/**
 * Recherche globale (Ctrl+K ou ⌘K) : joueurs (pseudo, email, Discord ID, Twitch ID), cartes,
 * saisons, événements et codes bêta. Flèches pour choisir, Entrée pour ouvrir.
 */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 0);
  }, [open]);
  useEffect(() => {
    if (!open || q.trim().length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<{ hits: SearchHit[] }>(`/admin/search?q=${encodeURIComponent(q.trim())}`, {
        signal: ctrl.signal,
      }).then(
        (r) => {
          setHits(r.hits);
          setIndex(0);
        },
        () => undefined,
      );
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, open]);

  const go = (h: SearchHit | undefined) => {
    if (!h) return;
    setOpen(false);
    setQ('');
    setHits([]);
    navigate(h.to);
  };

  return (
    <>
      <button
        type="button"
        className="search-trigger"
        onClick={() => setOpen(true)}
        data-testid="search-open"
      >
        Rechercher… <kbd>Ctrl K</kbd>
      </button>
      {open && (
        <div className="search-backdrop" onClick={() => setOpen(false)}>
          <div
            className="search-box"
            role="dialog"
            aria-label="Recherche globale"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              ref={input}
              className="input"
              placeholder="Joueur, email, Discord ID, carte, saison, événement, code bêta"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setIndex((i) => Math.min(hits.length - 1, i + 1));
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setIndex((i) => Math.max(0, i - 1));
                }
                if (e.key === 'Enter') go(hits[index]);
              }}
              data-testid="search-input"
            />
            <ul className="search-hits" role="listbox">
              {(q.trim().length >= 2 ? hits : []).map((h, i) => (
                <li key={`${h.kind}-${h.to}`} role="option" aria-selected={i === index}>
                  <button type="button" onClick={() => go(h)} onMouseEnter={() => setIndex(i)}>
                    <span className="px-label muted">{KIND_LABEL[h.kind]}</span>{' '}
                    <strong>{h.label}</strong> <span className="muted small">{h.detail}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

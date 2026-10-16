import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, api, errorMessage } from '../../api';
import { CombatPackArt, SwordsIcon } from '../../card/combat';
import { openPackState } from '../OpenPack';
import type { DuelHub, DuelLeaderboard } from './types';

/**
 * Écran Combat (spec §23, lot 4b) : rang et cotation, packs de combat gagnés, tutoriel (proposé
 * au premier passage), entraînement contre un bot, duel classé, decks, classement.
 */
export function Combat() {
  const navigate = useNavigate();
  const [hub, setHub] = useState<DuelHub | null>(null);
  const [board, setBoard] = useState<DuelLeaderboard | null>(null);
  const [deckId, setDeckId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const poll = useRef<number | null>(null);

  const load = useCallback(() => {
    api<DuelHub>('/duel').then(
      (h) => {
        setHub(h);
        setDeckId((d) => d ?? h.decks[0]?.id ?? null);
      },
      (err) => setError(errorMessage(err)),
    );
    api<DuelLeaderboard>('/duel/leaderboard').then(setBoard, () => undefined);
  }, []);
  useEffect(load, [load]);
  useEffect(
    () => () => {
      if (poll.current) window.clearInterval(poll.current);
      void api('/duels/queue', { method: 'DELETE' }).catch(() => undefined);
    },
    [],
  );

  const start = async (mode: 'bot' | 'ranked' | 'tutorial') => {
    setError(null);
    try {
      const r = await api<{ duelId: number | null }>('/duels', {
        method: 'POST',
        body: mode === 'tutorial' ? { mode } : { mode, deckId },
      });
      if (r.duelId) return navigate(`/combat/duel/${r.duelId}`);
      // Classé : en file, on relance toutes les 2 s (un bot prend le relais après 20 s).
      setSearching(true);
      poll.current = window.setInterval(() => {
        void api<{ duelId: number | null }>(`/duels/queue?deckId=${deckId}`).then((q) => {
          if (!q.duelId) return;
          if (poll.current) window.clearInterval(poll.current);
          navigate(`/combat/duel/${q.duelId}`);
        });
      }, 2000);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'duel_in_progress') {
        return navigate(`/combat/duel/${String(err.body.duelId)}`);
      }
      setError(
        err instanceof ApiError && err.code === 'deck_invalid'
          ? `Deck à corriger : ${(err.body.issues as string[]).join(', ')}.`
          : err instanceof ApiError && err.code === 'deck_required'
            ? 'Construis d’abord un deck.'
            : errorMessage(err),
      );
    }
  };
  const cancel = () => {
    if (poll.current) window.clearInterval(poll.current);
    setSearching(false);
    void api('/duels/queue', { method: 'DELETE' }).catch(() => undefined);
  };

  if (!hub) {
    return error ? (
      <p className="error center">{error}</p>
    ) : (
      <p className="muted center">Chargement…</p>
    );
  }
  const noDeck = !hub.decks.length;
  return (
    <section className="combat" data-testid="combat-hub">
      <header className="collection-head">
        <h1>Combat</h1>
      </header>

      <div className={`combat-hero rank-${hub.rank.key}`} data-testid="combat-rank">
        <span className="combat-emblem" aria-hidden="true">
          <SwordsIcon size={40} color="currentColor" />
        </span>
        <span className="combat-hero-text">
          <span className="px-label muted">Rang de la saison</span>
          <strong className="combat-hero-rank">{hub.rank.label}</strong>
          <span className="px-label">
            {hub.placementLeft > 0
              ? `Placement : ${hub.placementLeft} duel${hub.placementLeft > 1 ? 's' : ''} classé${hub.placementLeft > 1 ? 's' : ''} contre des bots`
              : `${hub.wins} victoire${hub.wins > 1 ? 's' : ''} sur ${hub.games} duel${hub.games > 1 ? 's' : ''} classé${hub.games > 1 ? 's' : ''}`}
          </span>
        </span>
      </div>

      {hub.active && (
        <Link
          to={`/combat/duel/${hub.active.id}`}
          className="btn combat-resume"
          data-testid="combat-resume"
        >
          Reprendre le duel en cours
        </Link>
      )}

      {hub.combatPacks > 0 && hub.combatPackTypeId && (
        <div className="panel combat-packs" data-testid="combat-packs">
          <CombatPackArt width={48} />
          <span>
            <strong>
              {hub.combatPacks} pack{hub.combatPacks > 1 ? 's' : ''} de combat
            </strong>
            <span className="muted"> · Édition Combat, une Combo ou mieux garantie</span>
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => navigate('/ouverture', { state: openPackState(hub.combatPackTypeId!) })}
          >
            Ouvrir
          </button>
        </div>
      )}

      <div className="combat-modes">
        <div className="panel combat-mode" data-testid="combat-tutorial">
          <h2 className="combat-mode-title">
            <span className="combat-mode-icon is-tuto" aria-hidden="true">
              ?
            </span>
            Tutoriel
          </h2>
          <p className="muted">
            Les règles en jouant, contre un bot, en 4 minutes environ.
            {!hub.tutorial.done && ' La première fois, il rapporte un pack de combat.'}
          </p>
          <button type="button" className="btn" onClick={() => void start('tutorial')}>
            {hub.tutorial.done
              ? 'Rejouer le tutoriel'
              : hub.tutorial.step > 0
                ? 'Reprendre le tutoriel'
                : 'Commencer'}
          </button>
        </div>

        <div className="panel combat-mode">
          <h2 className="combat-mode-title">
            <span className="combat-mode-icon" aria-hidden="true">
              <SwordsIcon size={18} color="currentColor" />
            </span>
            Duel
          </h2>
          {noDeck ? (
            <p className="muted">Il te faut un deck de 15 cartes de ta collection.</p>
          ) : (
            <label className="combat-deck-pick">
              <span className="px-label muted">Deck</span>
              <select
                value={deckId ?? ''}
                onChange={(e) => setDeckId(Number(e.target.value))}
                aria-label="Deck du duel"
              >
                {hub.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {searching ? (
            <div className="combat-search" role="status">
              <span className="px-label">Recherche d’un adversaire…</span>
              <button type="button" className="btn-link" onClick={cancel}>
                Annuler
              </button>
            </div>
          ) : (
            <div className="combat-actions">
              <button
                type="button"
                className="btn"
                disabled={noDeck}
                onClick={() => void start('ranked')}
              >
                Duel classé
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={noDeck}
                onClick={() => void start('bot')}
              >
                Entraînement
              </button>
            </div>
          )}
          {!hub.tutorial.done && (
            <p className="px-label combat-hint">Fais le tutoriel pour gagner un pack de combat.</p>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      </div>

      <section className="panel">
        <h2>Mes decks</h2>
        <ul className="combat-decks">
          {hub.decks.map((d) => (
            <li key={d.id}>
              <Link to={`/combat/deck/${d.id}`}>{d.name}</Link>
            </li>
          ))}
        </ul>
        <Link to="/combat/deck/nouveau" className="btn btn-small" data-testid="new-deck">
          Nouveau deck
        </Link>
        <p className="muted small">
          {hub.rules.deckSize} cartes, coût total {hub.rules.deckBudget} au plus,{' '}
          {hub.rules.maxCopies} exemplaires d’un même jeu au plus.
        </p>
      </section>

      <section className="panel">
        <h2>Classement</h2>
        {!board?.entries.length ? (
          <p className="muted">Personne n’est encore classé cette saison.</p>
        ) : (
          <ol className="combat-board" data-testid="combat-board">
            {board.entries.map((e) => (
              <li key={e.rank} data-me={e.me}>
                <span className="px-label">#{e.rank}</span>
                <strong>{e.username}</strong>
                <span className={`combat-rank-badge rank-${e.tier.key}`}>{e.tier.label}</span>
                <span className="muted">
                  {e.wins} / {e.games}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </section>
  );
}

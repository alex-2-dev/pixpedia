import { PixLoading } from '../../pix/PixMoments';
import { PlayerLink } from '../../components/community/PlayerLink';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, api, errorMessage } from '../../api';
import { CombatPackArt, SwordsIcon } from '../../card/combat';
import { openPackState } from '../openPackState';
import type {
  DuelChallenge,
  DuelChallenges,
  DuelHub,
  DuelLeaderboard,
  DuelPlayer,
  QueueState,
} from './types';
import { AdSlot } from '../../ads/AdSlot';

const LEVELS = [
  ['easy', 'Facile', 'Il se trompe souvent.'],
  ['normal', 'Normal', 'Un joueur moyen.'],
  ['hard', 'Difficile', 'Il bluffe peu et joue serré.'],
] as const;

const minutes = (iso: string, now: number) =>
  Math.max(0, Math.ceil((Date.parse(iso) - now) / 60_000));

/**
 * Écran Combat (spec §23, lot 4b) : rang, packs de combat gagnés, tutoriel, et trois façons de
 * jouer : contre un bot (3 niveaux), duel classé contre un joueur (file d'attente), ou défier un
 * joueur précis (recherche par pseudo, revanche, défis reçus), en amical.
 */
export function Combat() {
  const navigate = useNavigate();
  const [hub, setHub] = useState<DuelHub | null>(null);
  const [board, setBoard] = useState<DuelLeaderboard | null>(null);
  const [deckId, setDeckId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueState | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ q: string; players: DuelPlayer[]; recent: string[] } | null>(
    null,
  );
  const [challenges, setChallenges] = useState<DuelChallenges>({ incoming: [], outgoing: [] });
  const [now, setNow] = useState(() => Date.now());
  const poll = useRef<number | null>(null);
  const joined = useRef<Set<number>>(new Set());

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

  // Défis : relus toutes les 5 s. Un défi accepté par l'autre joueur nous emmène dans le duel.
  useEffect(() => {
    const read = () =>
      api<DuelChallenges>('/duel/challenges').then(
        (c) => {
          setChallenges(c);
          setNow(Date.now());
          const ready = c.outgoing.find(
            (o) => o.status === 'accepted' && o.duelId && !joined.current.has(o.id),
          );
          if (ready?.duelId) {
            joined.current.add(ready.id);
            navigate(`/combat/duel/${ready.duelId}`);
          }
        },
        () => undefined,
      );
    read();
    const t = window.setInterval(read, 5000);
    return () => window.clearInterval(t);
  }, [navigate]);

  // Recherche d'un joueur : 300 ms après la dernière frappe ; sans texte, les derniers adversaires.
  useEffect(() => {
    const q = query.trim();
    const t = window.setTimeout(() => {
      api<{ players: DuelPlayer[]; recent: string[] }>(
        `/duel/players?q=${encodeURIComponent(q)}`,
      ).then(
        (r) => setFound({ q, ...r }),
        () => undefined,
      );
    }, 300);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(
    () => () => {
      if (poll.current) window.clearInterval(poll.current);
      void api('/duels/queue', { method: 'DELETE' }).catch(() => undefined);
    },
    [],
  );

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.code === 'duel_in_progress') {
      return navigate(`/combat/duel/${String(err.body.duelId)}`);
    }
    setError(
      err instanceof ApiError && err.code === 'deck_invalid'
        ? `Deck à corriger : ${(err.body.issues as string[]).join(', ')}.`
        : err instanceof ApiError && err.code === 'deck_required'
          ? 'Construis d’abord un deck.'
          : err instanceof ApiError && err.code === 'challenge_pending'
            ? 'Un défi est déjà en cours avec ce joueur.'
            : err instanceof ApiError && err.code === 'player_in_duel'
              ? 'L’un de vous est déjà en duel.'
              : err instanceof ApiError && err.code.startsWith('challenge_')
                ? 'Ce défi n’est plus valable.'
                : errorMessage(err),
    );
  };

  const start = async (mode: 'bot' | 'ranked' | 'tutorial', level?: 'easy' | 'normal' | 'hard') => {
    setError(null);
    try {
      const r = await api<QueueState>('/duels', {
        method: 'POST',
        body: mode === 'tutorial' ? { mode } : { mode, deckId, ...(level ? { level } : {}) },
      });
      if (r.duelId) return navigate(`/combat/duel/${r.duelId}`);
      // Classé : en file, relancée toutes les 2 s (aussi pour ne pas être retiré de la file).
      setQueue(r);
      poll.current = window.setInterval(() => {
        void api<QueueState>(`/duels/queue?deckId=${deckId}`).then((q) => {
          if (!q.duelId) return setQueue(q);
          if (poll.current) window.clearInterval(poll.current);
          navigate(`/combat/duel/${q.duelId}`);
        });
      }, 2000);
    } catch (err) {
      fail(err);
    }
  };
  const cancel = () => {
    if (poll.current) window.clearInterval(poll.current);
    setQueue(null);
    void api('/duels/queue', { method: 'DELETE' }).catch(() => undefined);
  };
  /** Pendant la recherche : on la quitte et on s'entraîne contre un bot en attendant. */
  const practiseInstead = async () => {
    cancel();
    await start('bot', 'normal');
  };

  const challenge = async (username: string) => {
    setError(null);
    try {
      await api('/duel/challenges', { method: 'POST', body: { username, deckId } });
      setChallenges(await api<DuelChallenges>('/duel/challenges'));
    } catch (err) {
      fail(err);
    }
  };
  const accept = async (c: DuelChallenge) => {
    setError(null);
    try {
      const r = await api<{ duelId: number }>(`/duel/challenges/${c.id}/accept`, {
        method: 'POST',
        body: { deckId },
      });
      navigate(`/combat/duel/${r.duelId}`);
    } catch (err) {
      fail(err);
    }
  };
  const close = async (c: DuelChallenge) => {
    await api(`/duel/challenges/${c.id}`, { method: 'DELETE' }).catch(() => undefined);
    setChallenges(await api<DuelChallenges>('/duel/challenges'));
  };

  if (!hub) {
    return error ? <p className="error center">{error}</p> : <PixLoading />;
  }
  const noDeck = !hub.decks.length;
  const placement = hub.placementLeft > 0;
  const results = found?.q === query.trim() ? found : null;
  const pendingWith = new Set(
    challenges.outgoing.filter((c) => c.status === 'pending').map((c) => c.to.toLowerCase()),
  );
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
            {placement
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

      {challenges.incoming.length > 0 && (
        <div className="panel combat-incoming" data-testid="challenges-incoming" role="status">
          <h2>Défi reçu</h2>
          <ul className="combat-challenges">
            {challenges.incoming.map((c) => (
              <li key={c.id}>
                <span>
                  <PlayerLink username={c.from} /> te défie
                  <span className="muted small">
                    {' '}
                    · expire dans {minutes(c.expiresAt, now)} min
                  </span>
                </span>
                <span className="combat-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={noDeck}
                    onClick={() => void accept(c)}
                  >
                    Accepter
                  </button>
                  <button type="button" className="btn-link" onClick={() => void close(c)}>
                    Refuser
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {noDeck && <p className="error small">Il te faut un deck pour accepter.</p>}
        </div>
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

      <div className="panel combat-play" data-testid="combat-play">
        <h2>Jouer</h2>
        {noDeck ? (
          <p className="muted">Il te faut un deck de 15 cartes de ta collection pour jouer.</p>
        ) : (
          <label className="combat-deck-pick">
            <span className="px-label muted">Ton deck</span>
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
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!hub.tutorial.done && (
          <p className="px-label combat-hint">Fais le tutoriel pour gagner un pack de combat.</p>
        )}
      </div>

      <div className="combat-modes">
        <div className="panel combat-mode" data-testid="mode-bot">
          <h2 className="combat-mode-title">
            <span className="combat-mode-icon" aria-hidden="true">
              <SwordsIcon size={18} color="currentColor" />
            </span>
            Contre un bot
          </h2>
          <p className="muted">Entraînement : ni classement ni pack, pour tester un deck.</p>
          <div className="combat-levels" role="group" aria-label="Niveau du bot">
            {LEVELS.map(([level, label, hint]) => (
              <button
                key={level}
                type="button"
                className="combat-level"
                disabled={noDeck || queue !== null}
                onClick={() => void start('bot', level)}
                data-testid={`bot-${level}`}
              >
                <strong>{label}</strong>
                <span className="muted small">{hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="panel combat-mode" data-testid="mode-ranked">
          <h2 className="combat-mode-title">
            <span className="combat-mode-icon" aria-hidden="true">
              <SwordsIcon size={18} color="currentColor" />
            </span>
            Duel classé
          </h2>
          {queue ? (
            <div className="combat-search" role="status" data-testid="queue">
              <span className="px-label">
                Recherche d’un adversaire… {queue.waitedSeconds ?? 0} s
                {queue.searching && queue.searching > 1
                  ? ` · ${queue.searching} joueurs en recherche`
                  : ''}
              </span>
              <span className="combat-actions">
                <button type="button" className="btn-link" onClick={cancel}>
                  Annuler
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => void practiseInstead()}
                >
                  Plutôt jouer contre un bot
                </button>
              </span>
            </div>
          ) : (
            <>
              <p className="muted">
                {placement
                  ? `Ton placement se joue contre des bots (${hub.placementLeft} duel${hub.placementLeft > 1 ? 's' : ''} restant${hub.placementLeft > 1 ? 's' : ''}). Ensuite, des joueurs de ton niveau.`
                  : 'Contre un joueur de ton niveau. Compte pour le classement, et gagne des packs de combat.'}
              </p>
              <button
                type="button"
                className="btn"
                disabled={noDeck}
                onClick={() => void start('ranked')}
                data-testid="ranked-start"
              >
                {placement ? 'Jouer un duel de placement' : 'Chercher un adversaire'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="panel combat-mode" id="defis" data-testid="mode-challenge">
        <h2 className="combat-mode-title">
          <span className="combat-mode-icon" aria-hidden="true">
            <SwordsIcon size={18} color="currentColor" />
          </span>
          Défier un joueur
        </h2>
        <p className="muted">Un duel amical contre un joueur précis : ni classement ni pack.</p>
        <label className="combat-search-field">
          <span className="px-label muted">Pseudo</span>
          <input
            type="search"
            value={query}
            maxLength={40}
            placeholder="Rechercher un joueur"
            aria-label="Rechercher un joueur"
            onChange={(e) => setQuery(e.target.value)}
            data-testid="player-search"
          />
        </label>
        {!query.trim() && results?.recent.length ? (
          <div className="combat-recent" data-testid="recent-opponents">
            <span className="px-label muted">Derniers adversaires</span>
            {results.recent.map((name) => (
              <button
                key={name}
                type="button"
                className="btn btn-small btn-ghost"
                onClick={() => setQuery(name)}
              >
                {name}
              </button>
            ))}
          </div>
        ) : null}
        {query.trim().length >= 2 && results && (
          <ul className="combat-players" data-testid="player-results">
            {results.players.length === 0 && <li className="muted">Aucun joueur trouvé.</li>}
            {results.players.map((p) => (
              <li key={p.username}>
                <PlayerLink username={p.username} />
                <span className={`combat-rank-badge rank-${p.rank.key}`}>{p.rank.label}</span>
                {p.inDuel && <span className="px-label muted">en duel</span>}
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={noDeck || p.inDuel || pendingWith.has(p.username.toLowerCase())}
                  onClick={() => void challenge(p.username)}
                  data-testid={`challenge-${p.username}`}
                >
                  {pendingWith.has(p.username.toLowerCase()) ? 'Défi envoyé' : 'Défier'}
                </button>
              </li>
            ))}
          </ul>
        )}
        {challenges.outgoing.some((c) => c.status === 'pending') && (
          <ul className="combat-challenges" data-testid="challenges-outgoing">
            {challenges.outgoing
              .filter((c) => c.status === 'pending')
              .map((c) => (
                <li key={c.id}>
                  <span>
                    Défi envoyé à <PlayerLink username={c.to} />
                    <span className="muted small">
                      {' '}
                      · expire dans {minutes(c.expiresAt, now)} min
                    </span>
                  </span>
                  <button type="button" className="btn-link" onClick={() => void close(c)}>
                    Annuler
                  </button>
                </li>
              ))}
          </ul>
        )}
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
                <PlayerLink username={e.username} />
                <span className={`combat-rank-badge rank-${e.tier.key}`}>{e.tier.label}</span>
                <span className="muted">
                  {e.wins} / {e.games}
                </span>
              </li>
            ))}
          </ol>
        )}
        <AdSlot place="leaderboard" />
      </section>
    </section>
  );
}

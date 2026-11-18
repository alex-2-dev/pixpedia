import { PixLoading } from '../../pix/PixMoments';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  api,
  errorMessage,
  type FriendEntry,
  type FriendStatus,
  type FriendsView,
} from '../../api';
import { Avatar } from '../../components/community/Avatar';
import { CommunityNav } from '../../components/community/CommunityNav';
import { FRIEND_LABEL, useFriendActions } from '../../components/community/useFriendActions';
import { SearchField } from '../../components/ListControls';

type Found = FriendEntry & { friend: FriendStatus };

function Who({ f }: { f: FriendEntry }) {
  return (
    <Link to={`/joueur/${encodeURIComponent(f.username)}`} className="friend-who">
      <Avatar avatar={f.avatar} color={f.avatarColor} image={f.avatarImage} size={36} />
      <span>{f.username}</span>
    </Link>
  );
}

/**
 * Amis (lot 5, §25.3) : recherche par pseudo, demandes reçues et envoyées, liste (200 au plus),
 * joueurs bloqués. Pas de messagerie : on se parle par réactions et défis.
 */
export function Friends() {
  const [view, setView] = useState<FriendsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Found[]>([]);

  const load = useCallback(() => {
    api<FriendsView>('/friends').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  const [tick, setTick] = useState(0);
  const refresh = () => {
    load();
    setTick((t) => t + 1);
  };
  const actions = useFriendActions(refresh);

  useEffect(load, [load]);
  useEffect(() => {
    if (search.trim().length < 2) return;
    const ctrl = new AbortController();
    api<{ players: Found[] }>(`/players/search?q=${encodeURIComponent(search)}`, {
      signal: ctrl.signal,
    }).then(
      (r) => setFound(r.players),
      () => undefined,
    );
    return () => ctrl.abort();
  }, [search, tick]);

  if (error) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;
  const results = search.trim().length < 2 ? [] : found;

  return (
    <section className="friends" data-testid="friends">
      <header className="collection-head">
        <h1>Communauté</h1>
      </header>
      <CommunityNav />
      <p className="px-label muted">
        {view.friends.length} / {view.max} amis
      </p>
      {actions.error && <p className="error">{actions.error}</p>}

      <div className="panel friends-block">
        <SearchField
          value={search}
          onChange={setSearch}
          label="Chercher un joueur par son pseudo"
        />
        {results.length > 0 && (
          <ul className="friend-list" data-testid="friend-search">
            {results.map((p) => (
              <li key={p.username}>
                <Who f={p} />
                {p.friend === 'none' || p.friend === 'incoming' ? (
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={actions.pending}
                    onClick={() =>
                      p.friend === 'none' ? actions.add(p.username) : actions.accept(p.username)
                    }
                  >
                    {FRIEND_LABEL[p.friend]}
                  </button>
                ) : (
                  <span className="px-label muted">{FRIEND_LABEL[p.friend]}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {search.trim().length >= 2 && !results.length && (
          <p className="muted small">Aucun joueur trouvé.</p>
        )}
      </div>

      {view.incoming.length > 0 && (
        <div className="panel friends-block" data-testid="friend-incoming">
          <h2 className="px-label profile-section">Demandes reçues</h2>
          <ul className="friend-list">
            {view.incoming.map((f) => (
              <li key={f.username}>
                <Who f={f} />
                <span className="friend-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={actions.pending}
                    onClick={() => actions.accept(f.username)}
                  >
                    Accepter
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={actions.pending}
                    onClick={() => actions.remove(f.username)}
                  >
                    Refuser
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="panel friends-block" data-testid="friend-list">
        <h2 className="px-label profile-section">Mes amis</h2>
        {view.friends.length ? (
          <ul className="friend-list">
            {view.friends.map((f) => (
              <li key={f.username}>
                <Who f={f} />
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={actions.pending}
                  onClick={() => actions.remove(f.username)}
                  aria-label={`Retirer ${f.username} de mes amis`}
                >
                  Retirer
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">
            Pas encore d’ami : cherche un pseudo ci-dessus, ou ouvre le profil d’un joueur depuis un
            classement.
          </p>
        )}
      </div>

      {(view.fromLinked?.length ?? 0) > 0 && (
        <div className="panel friends-block" data-testid="friend-linked">
          <h2 className="px-label profile-section">Amis de tes autres comptes</h2>
          <p className="muted small">
            Chaque compte a ses propres amis. Ajoute-les aussi sur celui-ci si tu veux les voir dans
            ton fil.
          </p>
          <ul className="friend-list">
            {view.fromLinked!.map((f) => (
              <li key={f.username}>
                <Who f={f} />
                <span className="px-label muted">via {f.via}</span>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={actions.pending}
                  onClick={() => actions.add(f.username)}
                >
                  Ajouter
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.outgoing.length > 0 && (
        <div className="panel friends-block">
          <h2 className="px-label profile-section">Demandes envoyées</h2>
          <ul className="friend-list">
            {view.outgoing.map((f) => (
              <li key={f.username}>
                <Who f={f} />
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={actions.pending}
                  onClick={() => actions.remove(f.username)}
                >
                  Annuler
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.blocked.length > 0 && (
        <div className="panel friends-block">
          <h2 className="px-label profile-section">Joueurs bloqués</h2>
          <ul className="friend-list">
            {view.blocked.map((u) => (
              <li key={u}>
                <span>{u}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={actions.pending}
                  onClick={() => actions.unblock(u)}
                >
                  Débloquer
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

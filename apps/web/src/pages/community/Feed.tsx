import { PixLoading } from '../../pix/PixMoments';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { REACTIONS, type FeedScope } from '@pixpedia/shared';
import { api, errorMessage, type FeedItem } from '../../api';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { Avatar } from '../../components/community/Avatar';
import { CommunityNav } from '../../components/community/CommunityNav';
import { PlayerLink } from '../../components/community/PlayerLink';
import { useSession } from '../../session';

const SCOPES: [FeedScope, string, string][] = [
  ['friends', 'Mes amis', 'Ton activité et celle de tes amis.'],
  ['clan', 'Mon clan', 'L’activité des membres de ton clan.'],
  ['global', 'Tout le monde', 'Les tirages Boss final et Hall of Fame de tous les joueurs.'],
];

const ago = (s: string) => {
  const min = Math.round((Date.now() - new Date(s).getTime()) / 60_000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
};

function What({ item }: { item: FeedItem }) {
  const who = <PlayerLink username={item.username} />;
  const name = item.card?.name;
  switch (item.kind) {
    case 'drop_hof':
      return (
        <>
          {who} a tiré un <strong className="feed-hof">Hall of Fame</strong> : {name}
        </>
      );
    case 'drop_final':
      return (
        <>
          {who} a tiré un <strong className="feed-final">Boss final</strong> : {name}
        </>
      );
    case 'set_complete':
      return (
        <>
          {who} a terminé le set <strong>{item.payload.name}</strong>
        </>
      );
    case 'duel_rank':
      return (
        <>
          {who} atteint le rang <strong>{item.payload.label}</strong> en duel
        </>
      );
    case 'clan_join':
      return (
        <>
          {who} a rejoint le clan <strong>{item.payload.clan}</strong>
        </>
      );
    case 'clan_chest':
      return (
        <>
          Le clan <strong>{item.payload.clan}</strong> a ouvert son coffre
        </>
      );
  }
}

function Entry({ item, self }: { item: FeedItem; self: boolean }) {
  const [state, setState] = useState({ reactions: item.reactions, mine: item.mine });
  const [error, setError] = useState<string | null>(null);
  const toggle = (key: string) => {
    const next = state.mine === key ? null : key;
    const reactions = { ...state.reactions };
    if (state.mine) reactions[state.mine] = (reactions[state.mine] ?? 1) - 1;
    if (next) reactions[next] = (reactions[next] ?? 0) + 1;
    const before = state;
    // Mise à jour optimiste, annulée si le serveur refuse.
    setState({ reactions, mine: next });
    api(`/feed/${item.id}/react`, { method: 'POST', body: { reaction: next } }).catch((err) => {
      setState(before);
      setError(errorMessage(err));
    });
  };
  return (
    <li className="feed-entry panel" data-testid={`feed-${item.kind}`}>
      <Avatar avatar={item.avatar} color={item.avatarColor} image={item.avatarImage} size={40} />
      <div className="feed-body">
        <p>
          <What item={item} />
        </p>
        <span className="px-label muted">{ago(item.createdAt)}</span>
        <div className="feed-reactions" role="group" aria-label="Réactions">
          {REACTIONS.map((r) => {
            const n = state.reactions[r.key] ?? 0;
            if (self && !n) return null;
            return (
              <button
                key={r.key}
                type="button"
                className="feed-reaction"
                aria-pressed={state.mine === r.key}
                disabled={self}
                onClick={() => toggle(r.key)}
                data-testid={`react-${r.key}`}
              >
                <span aria-hidden="true">{r.label}</span>
                {n > 0 && <span className="feed-reaction-n">{n}</span>}
                <span className="sr-only">{`Réaction ${r.label}`}</span>
              </button>
            );
          })}
        </div>
        {error && <span className="error small">{error}</span>}
      </div>
      {item.card && (
        <Link to={`/carte/${item.card.cardId}`} className="feed-card" aria-label={item.card.name}>
          <Card data={toCardData(item.card)} width={72} />
        </Link>
      )}
    </li>
  );
}

/**
 * Fil d'activité (lot 5, §25.5) : généré par le jeu, sans texte libre ; réactions prédéfinies,
 * une par joueur et par entrée.
 */
export function Feed() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const scope = (SCOPES.find(([s]) => s === params.get('fil'))?.[0] ?? 'friends') as FeedScope;
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ items: FeedItem[]; next: number | null }>(`/feed?scope=${scope}`).then(
      (r) => {
        if (!alive) return;
        setItems(r.items);
        setNext(r.next);
      },
      (err) => alive && setError(errorMessage(err)),
    );
    return () => {
      alive = false;
    };
  }, [scope]);

  const more = () =>
    api<{ items: FeedItem[]; next: number | null }>(`/feed?scope=${scope}&before=${next}`).then(
      (r) => {
        setItems((list) => [...(list ?? []), ...r.items]);
        setNext(r.next);
      },
      (err) => setError(errorMessage(err)),
    );

  return (
    <section className="feed" data-testid="feed">
      <header className="collection-head">
        <h1>Communauté</h1>
      </header>
      <CommunityNav />
      <div className="segmented feed-scopes" role="group" aria-label="Fil">
        {SCOPES.map(([s, label]) => (
          <button
            key={s}
            type="button"
            aria-pressed={scope === s}
            onClick={() => {
              setItems(null);
              setParams(s === 'friends' ? {} : { fil: s }, { replace: true });
            }}
            data-testid={`feed-scope-${s}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="muted small">{SCOPES.find(([s]) => s === scope)?.[2]}</p>
      {error && <p className="error">{error}</p>}
      {!items ? (
        !error && <PixLoading />
      ) : !items.length ? (
        <p className="muted" data-testid="feed-empty">
          {scope === 'friends' ? (
            <>
              Rien pour l’instant. <Link to="/amis">Ajoute des amis</Link> pour suivre leurs
              tirages.
            </>
          ) : scope === 'clan' ? (
            <>
              Pas encore de clan. <Link to="/clan">Rejoins ou crée un clan</Link>.
            </>
          ) : (
            'Aucun Boss final ni Hall of Fame tiré pour le moment.'
          )}
        </p>
      ) : (
        <ul className="feed-list">
          {items.map((i) => (
            <Entry key={i.id} item={i} self={i.username === me?.username} />
          ))}
        </ul>
      )}
      {next && (
        <button type="button" className="btn btn-ghost load-more" onClick={() => void more()}>
          Afficher plus
        </button>
      )}
    </section>
  );
}

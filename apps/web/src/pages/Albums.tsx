import { PixLoading } from '../pix/PixMoments';
import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage, type AlbumCard, type AlbumSummary } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { Silhouette } from '../card/Silhouette';
import { Progress } from '../components/Progress';
import { useFeature } from '../flags';
import { useGridCardWidth } from '../useCardWidth';
import { AdSlot } from '../ads/AdSlot';

/**
 * Classeur (collection classique) et albums de saison : deux collections séparées, deux
 * raretés. Onglets en tête des deux pages.
 */
export function CollectionNav() {
  const seasons = useFeature('FEATURE_SEASONS');
  if (!seasons) return null;
  return (
    <nav className="segmented collection-nav" aria-label="Collections">
      <NavLink to="/codex" end className={({ isActive }) => (isActive ? 'is-active' : '')}>
        Classeur
      </NavLink>
      <NavLink to="/albums" className={({ isActive }) => (isActive ? 'is-active' : '')}>
        Albums de saison
      </NavLink>
    </nav>
  );
}

const date = (s: string) => new Date(s).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

/** Liste des albums : un par saison lancée, la saison en cours d'abord. */
export function Albums() {
  const [albums, setAlbums] = useState<AlbumSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ albums: AlbumSummary[] }>('/albums').then(
      (r) => setAlbums(r.albums),
      (err) => setError(errorMessage(err)),
    );
  }, []);
  return (
    <section className="collection albums">
      <header className="collection-head">
        <h1>Albums de saison</h1>
      </header>
      <CollectionNav />
      <p className="muted">
        Chaque saison a son album : un set fixe, numéroté, avec sa propre rareté. Il reste à toi une
        fois la saison finie. Ta collection classique est dans le classeur.
      </p>
      {error && <p className="error">{error}</p>}
      {!albums ? (
        !error && <PixLoading />
      ) : !albums.length ? (
        <p className="muted">Aucune saison lancée pour l’instant.</p>
      ) : (
        <ul className="album-list" data-testid="album-list">
          {albums.map((a) => (
            <li key={a.code}>
              <Link to={`/albums/${a.code}`} className="album-tile" data-testid={`album-${a.code}`}>
                <span className="album-tile-head">
                  <strong>
                    {a.code} · {a.name}
                  </strong>
                  <span className="px-label season-amber">
                    {a.current ? 'En cours' : 'Terminée'}
                  </span>
                </span>
                <Progress owned={a.owned} total={a.total} label={`Album ${a.code}`} />
                <span className="px-label muted">
                  {a.completedAt
                    ? `Complet le ${date(a.completedAt)}`
                    : `Depuis le ${date(a.startsAt)}${a.endsAt ? ` · fin le ${date(a.endsAt)}` : ''}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {albums !== null && <AdSlot place="albums" />}
    </section>
  );
}

/** Un album : les cartes du set, possédées ou en silhouette. Lecture seule. */
export function Album() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const width = useGridCardWidth(160);
  const [data, setData] = useState<{
    album: AlbumSummary & { current: boolean };
    cards: AlbumCard[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ album: AlbumSummary; cards: AlbumCard[] }>(`/albums/${code}`).then(setData, (err) =>
      setError(errorMessage(err)),
    );
  }, [code]);
  if (error) {
    return (
      <section className="collection">
        <p className="error">Album introuvable.</p>
        <Link to="/albums" className="btn">
          Albums de saison
        </Link>
      </section>
    );
  }
  if (!data) return <PixLoading />;
  const { album, cards } = data;
  return (
    <section className="collection album" data-testid="album">
      <header className="collection-head">
        <h1>
          {album.code} · {album.name}
        </h1>
        <span className="px-label muted">
          {album.owned} / {album.total}
        </span>
      </header>
      <CollectionNav />
      <Progress owned={album.owned} total={album.total} label={`Album ${album.code}`} />
      {album.completedAt && (
        <p className="season-amber px-label">
          Album complet le {new Date(album.completedAt).toLocaleString('fr-FR')}
        </p>
      )}
      {album.current && (
        <p className="muted">
          Saison en cours : les cartes qui manquent se fabriquent avec des jetons sur la{' '}
          <Link to="/saison">page Saison</Link>.
        </p>
      )}
      <ul className="card-grid" style={{ ['--card-w' as string]: `${width}px` }}>
        {cards.map((c) => (
          <li key={c.card.cardId} className="card-cell">
            {c.owned ? (
              <Card
                data={toCardData(c.card)}
                width={width}
                specialBack
                onActivate={() => navigate(`/carte/${c.card.cardId}?version=${album.code}`)}
              />
            ) : (
              <Silhouette card={c.card} width={width} />
            )}
            <span className="px-label muted album-number">
              #{String(c.number).padStart(3, '0')}
            </span>
          </li>
        ))}
      </ul>
      <AdSlot place="albums" />
    </section>
  );
}

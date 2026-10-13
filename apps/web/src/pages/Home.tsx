import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RARITIES, RARITY_KEYS } from '@pixpedia/shared';
import { api, type OpenResult, type PackType, type PacksResponse } from '../api';
import { HomePack } from '../components/HomePack';
import { useSession } from '../session';
import { openPackState } from './OpenPack';
import { formatRemaining, usePackClock } from '../packClock';

function Landing() {
  return (
    <section className="panel landing" aria-labelledby="title">
      <p className="px-label">Alex² présente</p>
      <h1 id="title">Pixpedia</h1>
      <p className="tagline">Collectionne tous les jeux vidéo jamais sortis.</p>
      <p className="muted">
        Ouvre des packs, découvre des jeux de toutes les époques et complète ta collection. Chaque
        carte est un vrai jeu vidéo.
      </p>
      <div className="actions">
        <Link to="/inscription" className="btn">
          Créer un compte
        </Link>
        <Link to="/connexion" className="btn btn-ghost">
          Se connecter
        </Link>
      </div>
    </section>
  );
}

/** Décompte du prochain pack, calé sur l'heure du serveur (voir PackClockProvider). */
function Countdown() {
  const { remaining } = usePackClock();
  if (remaining === null) return null;
  return (
    <span className="px-label" data-testid="next-pack">
      {remaining > 0 ? formatRemaining(remaining) : 'Arrivée…'}
    </span>
  );
}

/** Taux de drop publiés (spec §5.4). */
function DropRates({ pack }: { pack: PackType }) {
  return (
    <details className="panel rates">
      <summary>Taux de drop du {pack.name.toLowerCase()}</summary>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Carte</th>
              {[...RARITY_KEYS].reverse().map((r) => (
                <th key={r}>{RARITIES[r].label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pack.odds.map((slot, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                {[...RARITY_KEYS].reverse().map((r) => (
                  <td key={r}>{slot[r] ? `${slot[r]} %` : '·'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Après 10 packs sans Boss ou mieux, la 5e carte du pack suivant est au moins Boss. Finitions
        indépendantes : holo 1 sur {Math.round(1 / pack.finishOdds.holo)}, full art 1 sur{' '}
        {Math.round(1 / pack.finishOdds.fullart)}.
      </p>
    </details>
  );
}

/**
 * Tirage ouvert mais pas encore révélé jusqu'au bout (retour à l'accueil pendant la déchirure,
 * onglet fermé, autre appareil) : rien n'est perdu, les cartes attendent sur le serveur.
 */
function PendingOpenings() {
  const navigate = useNavigate();
  const [pending, setPending] = useState<OpenResult[]>([]);
  useEffect(() => {
    api<{ openings: OpenResult[] }>('/openings/pending').then(
      (r) => setPending(r.openings),
      () => setPending([]),
    );
  }, []);
  if (!pending.length) return null;
  const hidden = pending.reduce((n, o) => n + o.total - o.revealedCount, 0);
  const ids = pending.map((o) => o.openingId).join(',');
  return (
    <div className="panel pending-opening" role="status" data-testid="pending-opening">
      <p>
        <strong>Tu as un tirage à révéler</strong> : {hidden} carte{hidden > 1 ? 's' : ''}{' '}
        {pending.length > 1 ? `dans ${pending.length} packs` : ''} t’attend
        {hidden > 1 ? 'ent' : ''}.
      </p>
      <div className="pack-buttons">
        <button type="button" className="btn" onClick={() => navigate(`/ouverture?reprise=${ids}`)}>
          Reprendre
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => navigate(`/ouverture?reprise=${ids}&recap=1`)}
        >
          Tout révéler
        </button>
      </div>
    </div>
  );
}

function PackHome() {
  const { me, refresh } = useSession();
  const { pulse } = usePackClock();
  // Stock relu sur le serveur à chaque arrivée sur l'accueil (jamais une valeur gardée en cache).
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const navigate = useNavigate();
  const [packs, setPacks] = useState<PackType[]>([]);
  const [extraCost, setExtraCost] = useState(50);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    api<PacksResponse>('/packs').then(
      (r) => {
        setPacks(r.packs);
        setExtraCost(r.extraStandardPackShards);
      },
      () => setPacks([]),
    );
  }, []);
  if (!me) return null;
  const standard = packs.find((p) => p.code === 'standard');
  const thematic = packs.filter((p) => p.cost > 0);
  const canOpen = me.packsAvailable > 0 && standard;
  /** `paid` : pack payé en éclats, l'écran d'ouverture ne propose pas d'en rouvrir un. */
  // Une seule ouverture par clic : le pack et les boutons sont désactivés dès le premier
  // (les clés d'idempotence sont créées une fois, dans openPackState).
  const go = (packTypeId: number, useShards = false, paid = useShards, count = 1) => {
    if (opening) return;
    setOpening(true);
    navigate('/ouverture', { state: openPackState(packTypeId, { count, useShards, paid }) });
  };

  return (
    <section className="pack-home">
      <PendingOpenings />
      {standard && (
        <HomePack
          count={me.packsAvailable}
          disabled={!canOpen || opening}
          onOpen={() => go(standard.id, false, false, me.packsAvailable)}
        />
      )}
      <div className="pack-info">
        <p className="px-label">Pack standard · 5 cartes</p>
        <p className="stock">
          <strong key={pulse} className={pulse ? 'stock-pulse' : undefined} data-testid="stock">
            {me.packsAvailable}
          </strong>{' '}
          / {me.packsMax} packs
        </p>
        <p className="muted small">
          {me.nextPackAt ? (
            <>
              Prochain pack dans <Countdown />
            </>
          ) : (
            'Stock plein'
          )}
        </p>
        {me.packsAvailable > 0 || !standard ? (
          <div className="pack-buttons">
            <button
              type="button"
              className="btn"
              disabled={!canOpen || opening}
              onClick={() => go(standard!.id)}
            >
              Ouvrir 1
            </button>
            {me.packsAvailable > 1 && standard && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={opening}
                onClick={() => go(standard.id, false, false, me.packsAvailable)}
              >
                Tout ouvrir ({me.packsAvailable})
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={me.shards < extraCost}
            onClick={() => go(standard.id, true)}
          >
            Acheter un pack · {extraCost} éclats
          </button>
        )}
        <p className="muted small">
          <span className="px-label shards">{me.shards} éclats</span> · gagnés en recyclant tes
          doublons
        </p>
      </div>

      {thematic.length > 0 && (
        <div className="thematic">
          <h2>Packs thématiques</h2>
          <p className="muted small">
            Un pack de 5 cartes tirées dans un seul set, contre des éclats. Mêmes taux de drop que
            le pack standard.
          </p>
          <ul className="thematic-list">
            {thematic.map((p) => (
              <li key={p.id} className="panel thematic-pack">
                <span className="thematic-name">{p.name}</span>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={me.shards < p.cost}
                  onClick={() => go(p.id, false, true)}
                  aria-label={`Ouvrir le ${p.name} pour ${p.cost} éclats`}
                >
                  {p.cost} éclats
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {standard && <DropRates pack={standard} />}
    </section>
  );
}

export function Home() {
  const { me } = useSession();
  if (me === undefined) return <p className="muted center">Chargement…</p>;
  return me ? <PackHome /> : <Landing />;
}

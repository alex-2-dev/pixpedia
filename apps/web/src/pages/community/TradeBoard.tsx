import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type TradeBoardView, type TradeCard } from '../../api';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { CardGrid } from '../../components/CardGrid';
import { CardZoom } from '../../components/CardZoom';
import { CommunityNav } from '../../components/community/CommunityNav';
import { PlayerLink } from '../../components/community/PlayerLink';
import { PixLoading } from '../../pix/PixMoments';
import { useGridCardWidth } from '../../useCardWidth';

/** Lien vers une proposition d'échange déjà remplie (exemplaires à donner et à recevoir). */
export function tradeLink(username: string, give: number[], take: number[]) {
  const q = new URLSearchParams();
  if (give.length) q.set('donner', give.join(','));
  if (take.length) q.set('recevoir', take.join(','));
  const s = q.toString();
  return `/echanges/nouveau/${encodeURIComponent(username)}${s ? `?${s}` : ''}`;
}

function Cards({
  cards,
  testId,
  caption,
}: {
  cards: TradeCard[];
  testId?: string;
  caption?: (c: TradeCard, i: number) => React.ReactNode;
}) {
  const width = useGridCardWidth(150);
  const [zoom, setZoom] = useState<TradeCard | null>(null);
  return (
    <>
      <CardGrid width={width} className="trade-cards" testId={testId}>
        {cards.map((c, i) => (
          <li key={`${c.cardId}-${c.copyId ?? i}`} className="card-cell trade-pick">
            <Card data={toCardData(c)} width={width} onActivate={() => setZoom(c)} />
            {caption?.(c, i)}
          </li>
        ))}
      </CardGrid>
      {zoom && <CardZoom card={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * Bourse d'échange (`FEATURE_TRADE_BOARD`, 06/12) : tes cartes cherchées (liste de souhaits)
 * contre les doublons que les autres gardent pour l'échange, et l'inverse. « Proposer » ouvre
 * la proposition habituelle déjà remplie : les règles des échanges s'appliquent à l'envoi.
 */
export function TradeBoard() {
  const [view, setView] = useState<TradeBoardView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<TradeBoardView>('/trades/board').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;
  return (
    <section className="friends trades-page trade-board" data-testid="trade-board">
      <header className="collection-head">
        <h1>Communauté</h1>
      </header>
      <CommunityNav />
      <p className="muted small">
        Tes cartes cherchées : ta liste de souhaits ({plural(view.wished, 'carte')}), à remplir
        depuis la fiche d’une carte. Tes doublons proposés : ceux que tu gardes pour l’échange (
        {view.marked} pour l’instant). Ta liste de souhaits n’est visible des autres que si tu
        gardes au moins un doublon pour l’échange. Un échange se propose toujours carte contre
        carte.
      </p>

      <h2 className="px-label profile-section">Correspondances</h2>
      {view.matches.length ? (
        <ul className="trade-list" data-testid="board-matches">
          {view.matches.map((m) => (
            <li key={m.username} className="panel trade" data-testid={`board-match-${m.username}`}>
              <header className="trade-head">
                <span>
                  <PlayerLink username={m.username} />
                  {m.mutual && <span className="board-badge">Échange possible</span>}
                </span>
                <Link
                  className="btn btn-small"
                  to={tradeLink(
                    m.username,
                    m.theyWant.map((c) => c.copyId!),
                    m.theyHave.map((c) => c.copyId!),
                  )}
                  data-testid="board-propose"
                >
                  Proposer un échange
                </Link>
              </header>
              <div className="trade-sides">
                <div>
                  <span className="px-label muted">Tu l’as, {m.username} la cherche</span>
                  {m.theyWant.length ? (
                    <Cards cards={m.theyWant} />
                  ) : (
                    <p className="muted small">Aucune carte de sa liste dans tes doublons.</p>
                  )}
                </div>
                <span className="trade-arrow" aria-hidden="true">
                  ⇄
                </span>
                <div>
                  <span className="px-label muted">{m.username} l’a, tu la cherches</span>
                  {m.theyHave.length ? (
                    <Cards cards={m.theyHave} />
                  ) : (
                    <p className="muted small">Aucune carte de ta liste dans ses doublons.</p>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">
          Aucune correspondance pour l’instant. Ajoute des cartes à ta liste de souhaits et garde
          tes doublons pour l’échange : la bourse te montre qui a quoi.
        </p>
      )}

      <div className="panel friends-block">
        <h2 className="px-label profile-section">Proposées par les joueurs</h2>
        {view.offers.length ? (
          <Cards
            testId="board-offers"
            cards={view.offers.map((o) => o.card)}
            caption={(_, i) => {
              const o = view.offers[i]!;
              return (
                <span className="small board-players">
                  {o.players.map((p) => (
                    <Link key={p.username} to={tradeLink(p.username, [], [p.copyId])}>
                      {p.username}
                    </Link>
                  ))}
                  {o.count > o.players.length && (
                    <span className="muted">+{o.count - o.players.length}</span>
                  )}
                </span>
              );
            }}
          />
        ) : (
          <p className="muted small">Aucun doublon proposé pour l’instant.</p>
        )}
      </div>

      <div className="panel friends-block">
        <h2 className="px-label profile-section">Cherchées par les joueurs</h2>
        {view.wants.length ? (
          <Cards
            testId="board-wants"
            cards={view.wants.map((w) => ({ ...w.card, finish: 'normal', combat: false }))}
            caption={(_, i) => {
              const w = view.wants[i]!;
              return (
                <span className="small board-players">
                  <span className="muted">{plural(w.count, 'joueur')}</span>
                  {w.mine
                    ? w.players.map((u) => (
                        <Link key={u} to={tradeLink(u, [w.mine!.copyId], [])}>
                          {u}
                        </Link>
                      ))
                    : null}
                  {w.mine && <span className="board-badge">Tu l’as en double</span>}
                </span>
              );
            }}
          />
        ) : (
          <p className="muted small">Aucune carte cherchée pour l’instant.</p>
        )}
      </div>
    </section>
  );
}

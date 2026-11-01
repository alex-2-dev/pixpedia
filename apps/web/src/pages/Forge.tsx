import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, type CardView, type Rarity } from '@pixpedia/shared';
import { api, errorMessage, type CardDetail, type ForgeStatus } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import type { CardData } from '../card/types';
import { CardGrid } from '../components/CardGrid';
import { ForgeScreen } from '../components/economy/ForgeScreen';
import { PixLoading } from '../pix/PixMoments';
import { useFeature } from '../flags';
import { useSession } from '../session';
import { useGridCardWidth } from '../useCardWidth';

interface ForgeOverview {
  costs: Record<Rarity, number>;
  undiscoveredMultiplier: Record<Rarity, number>;
  limits: { hof: { used: number; limit: number }; final: { used: number; limit: number } };
  hofPool: number;
  recent: (CardView & { forgedAt: string })[];
}

interface Wishlist {
  shards: number;
  size: number;
  cards: (CardView & { forgeCost: number; discovered: boolean })[];
}

/** Dos d'un Hall of Fame encore inconnu (forge mystère) : seul son dos est montré. */
const MYSTERY_HOF: CardData = {
  id: 0,
  number: '???',
  series: '',
  name: 'Hall of Fame mystère',
  year: null,
  platform: null,
  family: null,
  rarity: 'hof',
  cost: 0,
  stats: { atk: 0, def: 0, pv: 0, vit: 0 },
  cover: null,
  discovered: true,
};

/** Enclume et braises en pixel (bandeau de la page). */
function ForgeHeroArt() {
  return (
    <svg
      className="forge-hero-art"
      viewBox="0 0 48 28"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <rect x="6" y="10" width="34" height="5" fill="#5B5466" />
      <rect x="2" y="10" width="6" height="3" fill="#5B5466" />
      <rect x="6" y="10" width="34" height="1" fill="#8A8197" />
      <rect x="16" y="15" width="16" height="4" fill="#4A4455" />
      <rect x="12" y="19" width="24" height="3" fill="#3A3444" />
      <rect x="10" y="22" width="28" height="5" fill="#2E2639" />
      <rect x="38" y="2" width="8" height="4" fill="#8A8197" />
      <rect x="41" y="6" width="2" height="5" fill="#7A4E2A" />
      <rect className="forge-ember e1" x="20" y="6" width="2" height="2" fill="#FFD23F" />
      <rect className="forge-ember e2" x="26" y="4" width="2" height="2" fill="#FF8A3D" />
      <rect className="forge-ember e3" x="31" y="7" width="2" height="2" fill="#FFD23F" />
    </svg>
  );
}

/**
 * Page Forge (01/11, `FEATURE_FORGE_PAGE`) : forge mystère d'un Hall of Fame au hasard, la liste
 * de souhaits prête à forger, le barème par rareté et les dernières cartes forgées. Toute carte
 * forgée est liée au compte et ne se transforme jamais en éclats.
 */
export function Forge() {
  const { me, refresh } = useSession();
  const width = useGridCardWidth(150);
  const wishBoost = useFeature('FEATURE_WISHLIST_BOOST');
  const [overview, setOverview] = useState<ForgeOverview | null>(null);
  const [wish, setWish] = useState<Wishlist | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<
    | { kind: 'mystery' }
    | { kind: 'card'; cardId: number; card: CardData; status: ForgeStatus }
    | null
  >(null);

  const load = useCallback(() => {
    api<ForgeOverview>('/forge').then(setOverview, (err) => setError(errorMessage(err)));
    api<Wishlist>('/wishlist').then(setWish, () => setWish(null));
  }, []);
  useEffect(load, [load]);

  if (error) {
    return (
      <section className="panel center">
        <p className="error">{error}</p>
      </section>
    );
  }
  if (!overview || !me) return <PixLoading />;

  const shards = me.shards;
  const hof = overview.limits.hof;
  const hofCost = overview.costs.hof;
  const mysteryStatus: ForgeStatus = {
    cost: hofCost,
    baseCost: hofCost,
    discovered: true,
    allowed: hof.used < hof.limit && shards >= hofCost && overview.hofPool > 0,
    reason: hof.used >= hof.limit ? 'season_limit' : shards < hofCost ? 'not_enough_shards' : null,
    used: hof.used,
    limit: hof.limit,
  };

  const forgeMystery = async (idempotencyKey: string): Promise<CardData> => {
    const r = await api<{ cardId: number }>('/forge/hof-random', {
      method: 'POST',
      body: { idempotencyKey },
    });
    const card = await api<CardDetail>(`/cards/${r.cardId}`);
    return toCardData({ ...card, finish: 'normal', isNew: false });
  };

  const openWish = async (c: Wishlist['cards'][number]) => {
    try {
      const status = await api<ForgeStatus>(`/forge/${c.cardId}`);
      setScreen({
        kind: 'card',
        cardId: c.cardId,
        card: toCardData({ ...c, finish: 'normal', isNew: false }),
        status,
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="forge-page" data-testid="forge-page">
      <header className="forge-hero">
        <ForgeHeroArt />
        <div className="forge-hero-text">
          <p className="px-label forge-kicker">Atelier de cartes</p>
          <h1>La Forge</h1>
          <p className="muted">
            Transforme tes éclats en cartes. Tout ce qui sort de l’enclume est lié à ton compte.
          </p>
        </div>
        <span className="forge-shards px-label" data-testid="forge-shards">
          ◆ {shards.toLocaleString('fr-FR')} éclats
        </span>
      </header>

      <article className="forge-mystery panel" data-testid="forge-mystery">
        <div className="forge-mystery-card">
          <Card data={MYSTERY_HOF} width={150} tilt={false} flipped specialBack />
          <span className="forge-mystery-q" aria-hidden="true">
            ?
          </span>
        </div>
        <div className="forge-mystery-info">
          <p className="px-label forge-kicker">Forge mystère</p>
          <h2>Un Hall of Fame au hasard</h2>
          <p className="muted">
            L’enclume choisit parmi les {overview.hofPool.toLocaleString('fr-FR')} Hall of Fame du
            jeu. Tu la découvres au refroidissement : un nouveau trésor ou un doublon pour ton deck
            de combat.
          </p>
          <dl className="forge-facts">
            <div>
              <dt>Coût</dt>
              <dd>◆ {hofCost.toLocaleString('fr-FR')}</dd>
            </div>
            <div>
              <dt>Cette saison</dt>
              <dd>
                {hof.used} / {hof.limit}
              </dd>
            </div>
          </dl>
          <div className="forge-gauge" aria-hidden="true">
            <span style={{ width: `${Math.min(100, (shards / hofCost) * 100)}%` }} />
          </div>
          <button
            type="button"
            className="btn"
            disabled={!mysteryStatus.allowed}
            onClick={() => setScreen({ kind: 'mystery' })}
            data-testid="forge-mystery-go"
          >
            {hof.used >= hof.limit
              ? 'Déjà forgé cette saison'
              : shards < hofCost
                ? `Encore ${(hofCost - shards).toLocaleString('fr-FR')} éclats`
                : 'Allumer la forge'}
          </button>
        </div>
      </article>

      <section className="forge-section" aria-labelledby="forge-wish">
        {wishBoost && (
          <p className="muted small" data-testid="wish-boost">
            Bonus : les cartes de ta liste tombent ×1,5 plus souvent dans le pack classique.
          </p>
        )}
        <h2 id="forge-wish">
          Ta liste de souhaits{' '}
          <span className="px-label muted">
            {wish?.cards.length ?? 0} / {wish?.size ?? 5}
          </span>
        </h2>
        {!wish?.cards.length ? (
          <p className="muted">
            Ajoute des cartes depuis leur fiche (« Ajouter aux souhaits ») : elles t’attendent ici,
            prêtes à forger. Les Hall of Fame passent par la forge mystère.
          </p>
        ) : (
          <CardGrid width={width} className="forge-wish-grid" testId="forge-wish-grid">
            {wish.cards.map((c) => {
              const ready = shards >= c.forgeCost;
              const isHof = c.rarity === 'hof';
              return (
                <li key={c.cardId} className="forge-wish">
                  <Link to={`/carte/${c.cardId}`} aria-label={c.name}>
                    <Card
                      data={toCardData({ ...c, finish: 'normal', isNew: false })}
                      width={width}
                      tilt={false}
                    />
                  </Link>
                  <div className="forge-gauge" aria-hidden="true">
                    <span
                      className={ready ? 'is-ready' : undefined}
                      style={{ width: `${Math.min(100, (shards / c.forgeCost) * 100)}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={!ready || isHof}
                    onClick={() => void openWish(c)}
                  >
                    {isHof ? 'Forge mystère' : `◆ ${c.forgeCost.toLocaleString('fr-FR')}`}
                  </button>
                </li>
              );
            })}
          </CardGrid>
        )}
      </section>

      <section className="forge-section" aria-labelledby="forge-prices">
        <h2 id="forge-prices">Le barème</h2>
        <table className="forge-prices">
          <thead>
            <tr>
              <th>Rareté</th>
              <th>Déjà tirée</th>
              <th>Jamais tirée</th>
            </tr>
          </thead>
          <tbody>
            {RARITY_KEYS.map((r) => (
              <tr key={r}>
                <td>
                  <span
                    className="forge-dot"
                    style={{ background: RARITIES[r].color ?? '#4FE3D1' }}
                  />{' '}
                  {RARITIES[r].label}
                </td>
                {r === 'hof' ? (
                  <td colSpan={2}>◆ {overview.costs.hof.toLocaleString('fr-FR')} · au hasard</td>
                ) : (
                  <>
                    <td>◆ {overview.costs[r].toLocaleString('fr-FR')}</td>
                    <td>
                      ◆{' '}
                      {Math.round(
                        overview.costs[r] * overview.undiscoveredMultiplier[r],
                      ).toLocaleString('fr-FR')}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Limites de la saison : {overview.limits.hof.limit} Hall of Fame et{' '}
          {overview.limits.final.limit} Boss finals ({overview.limits.final.used} forgé
          {overview.limits.final.used > 1 ? 's' : ''}). Les éclats se gagnent en jouant : doublons,
          missions, passe.
        </p>
      </section>

      {overview.recent.length > 0 && (
        <section className="forge-section" aria-labelledby="forge-recent">
          <h2 id="forge-recent">Sorties de l’enclume</h2>
          <CardGrid width={width} testId="forge-recent">
            {overview.recent.map((c, i) => (
              <li key={`${c.cardId}-${i}`}>
                <Link to={`/carte/${c.cardId}`} aria-label={c.name}>
                  <Card
                    data={toCardData({ ...c, finish: 'normal', isNew: false })}
                    width={width}
                    tilt={false}
                  />
                </Link>
              </li>
            ))}
          </CardGrid>
        </section>
      )}

      {screen?.kind === 'mystery' && (
        <ForgeScreen
          cardId={0}
          card={MYSTERY_HOF}
          status={mysteryStatus}
          mystery={{ forge: forgeMystery }}
          onClose={() => setScreen(null)}
          onForged={() => {
            void refresh();
            load();
          }}
        />
      )}
      {screen?.kind === 'card' && (
        <ForgeScreen
          cardId={screen.cardId}
          card={screen.card}
          status={screen.status}
          onClose={() => setScreen(null)}
          onForged={() => {
            void refresh();
            load();
          }}
        />
      )}
    </section>
  );
}

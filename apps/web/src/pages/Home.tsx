import { AppLinksPanel } from '../components/AppLinks';
import { PixDay } from '../pix/PixDirector';
import { PixLoading } from '../pix/PixMoments';
import { EventBanner, EventCollectedLine, useHomeEvents } from '../components/EventBanner';
import { PushPrompt } from '../components/PushPrompt';
import { EmailVerificationBanner } from '../components/EmailVerification';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, sharedSlotOdds } from '@pixpedia/shared';
import { api, type Me, type OpenResult, type PackType, type PacksResponse } from '../api';
import { HomePack } from '../components/HomePack';
import { FirstWeek } from '../components/economy/FirstWeek';
import { HomeQuickBar } from '../components/HomeQuickBar';
import { WishlistGauge } from '../components/economy/Wishlist';
import { useFeature } from '../flags';
import { useSession } from '../session';
import { openPackState, resumeState } from './openPackState';
import { formatRemaining, usePackClock } from '../packClock';
import { AdSlot } from '../ads/AdSlot';
import { RewardedOffers } from '../ads/RewardedOffers';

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

/** « +30 éclats de connexion », une fois par jour (spec §26.6). */
const giftLabel = (g: { shards: number; seasonPacks: number }) =>
  [
    g.seasonPacks ? `${g.seasonPacks} pack${g.seasonPacks > 1 ? 's' : ''} de saison` : null,
    g.shards ? `${g.shards} éclats` : null,
  ]
    .filter(Boolean)
    .join(' + ');

/** Série de connexion (01/11) : jours d'affilée et prochain cadeau. */
function StreakBar({ streak }: { streak: NonNullable<Me['streak']> }) {
  return (
    <div className="panel streak-bar" data-testid="streak">
      <span className="streak-flame" aria-hidden="true">
        🔥
      </span>
      <span>
        <strong className="px-label">
          Série · {streak.days} jour{streak.days > 1 ? 's' : ''}
        </strong>
        <span className="muted small">
          {streak.next && streak.inDays
            ? ` Prochain cadeau dans ${streak.inDays} jour${streak.inDays > 1 ? 's' : ''} : ${giftLabel(streak.next)}.`
            : ''}{' '}
          Un jour manqué est pardonné une fois par semaine.
        </span>
      </span>
    </div>
  );
}

function DailyReward({ amount }: { amount: number | null }) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!amount) return;
    const t = setTimeout(() => setDismissed(true), 4000);
    return () => clearTimeout(t);
  }, [amount]);
  if (!amount || dismissed) return null;
  return (
    <div className="pack-toast" role="status" data-testid="daily-reward">
      +{amount} éclats de connexion
    </div>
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
  const shared = sharedSlotOdds(pack.odds);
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
            {(shared ? [shared] : pack.odds).map((slot, i) => (
              <tr key={i}>
                <td>{shared ? 'Chaque carte' : i + 1}</td>
                {[...RARITY_KEYS].reverse().map((r) => (
                  <td key={r}>{slot[r] ? `${slot[r]} %` : '·'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Le pack standard ne contient que des jeux connus ; les autres se trouvent dans les packs de
        la boutique. Après 10 packs sans Boss ou mieux, la 5e carte du pack suivant est au moins
        Boss. Finitions indépendantes : holo 1 sur {Math.round(1 / pack.finishOdds.holo)}, full art
        1 sur {Math.round(1 / pack.finishOdds.fullart)}.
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
  const ids = pending.map((o) => o.openingId);
  return (
    <div className="panel pending-opening" role="status" data-testid="pending-opening">
      <p>
        <strong>Tu as un tirage à révéler</strong> : {hidden} carte{hidden > 1 ? 's' : ''}{' '}
        {pending.length > 1 ? `dans ${pending.length} packs` : ''} t’attend
        {hidden > 1 ? 'ent' : ''}.
      </p>
      <div className="pack-buttons">
        <button
          type="button"
          className="btn"
          onClick={() => navigate('/ouverture', { state: resumeState(ids) })}
        >
          Reprendre
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => navigate('/ouverture', { state: resumeState(ids, true) })}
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
  const economy = useFeature('FEATURE_ECONOMY');
  const shopMulti = useFeature('FEATURE_SHOP_MULTI');
  const [opening, setOpening] = useState(false);
  const events = useHomeEvents();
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
  const multi = shopMulti;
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
      <HomeQuickBar economy={economy} />
      <EmailVerificationBanner />
      <PixDay />
      {economy && <DailyReward amount={me.dailyReward ?? null} />}
      {economy && me.streakReward && (
        <div className="pack-toast streak-toast" role="status" data-testid="streak-reward">
          Série de {me.streakReward.days} jours : +{giftLabel(me.streakReward)} !
        </div>
      )}
      {economy && me.streak && me.streak.days > 0 && <StreakBar streak={me.streak} />}
      {economy && <FirstWeek />}
      <PendingOpenings />
      {events.main && <EventBanner event={events.main} />}
      <PushPrompt />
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
            {/* Retour #13 : 5 ou 10 d'un coup (lot FEATURE_SHOP_MULTI), ou tout le stock. */}
            {multi &&
              standard &&
              [5, 10]
                .filter((n) => n < me.packsAvailable)
                .map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="btn btn-ghost"
                    disabled={opening}
                    onClick={() => go(standard.id, false, false, n)}
                    data-testid={`open-${n}`}
                  >
                    Ouvrir {n}
                  </button>
                ))}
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
        ) : null}
        {/* Options pour avoir plus (05/12) : l'achat en éclats et les pubs récompensées dans la
            même rangée, pour les comparer ; l'achat seulement stock vide, comme avant. */}
        <div className="pack-offers" data-testid="pack-offers">
          {me.packsAvailable === 0 && standard && (
            <div className="pack-offer" data-testid="buy-standard">
              <p className="px-label pack-offer__label">Avec tes éclats</p>
              <p className="pack-offer__text">
                <strong>1 pack classique</strong>
                <span className="muted small"> · {extraCost.toLocaleString('fr-FR')} éclats</span>
              </p>
              <div className="pack-offer__actions">
                {(multi ? [1, 5, 10] : [1]).map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={n === 1 ? 'btn' : 'btn btn-ghost'}
                    disabled={me.shards < extraCost * n || opening}
                    onClick={() => go(standard.id, true, true, n)}
                    data-testid={`buy-standard-${n}`}
                    aria-label={`Acheter ${n === 1 ? 'un pack' : `${n} packs`} pour ${(
                      extraCost * n
                    ).toLocaleString('fr-FR')} éclats`}
                  >
                    {n === 1 ? 'Acheter' : `×${n}`} · {(extraCost * n).toLocaleString('fr-FR')} ◆
                  </button>
                ))}
              </div>
            </div>
          )}
          <RewardedOffers packsAvailable={me.packsAvailable} onReward={() => void refresh()} />
        </div>
        <p className="muted small">
          <span className="px-label shards">{me.shards} éclats</span> · gagnés en recyclant tes
          doublons
        </p>
      </div>

      {economy && <WishlistGauge />}
      <AppLinksPanel />
      <div className="panel shop-teaser">
        <div>
          <h2>Boutique</h2>
          <p className="muted small">
            Plus de 300 packs thématiques (époques, genres, plateformes, franchises, studios),
            achetés avec tes éclats.
          </p>
        </div>
        <Link to="/boutique" className="btn">
          Voir la boutique
        </Link>
      </div>
      {standard && <DropRates pack={standard} />}
      {events.collected.map((e) => (
        <EventCollectedLine key={e.code} event={e} />
      ))}
      <AdSlot place="home" />
    </section>
  );
}

export function Home() {
  const { me } = useSession();
  if (me === undefined) return <PixLoading />;
  return me ? <PackHome /> : <Landing />;
}

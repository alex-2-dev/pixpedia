import { AppLinksPanel } from '../components/AppLinks';
import { PixDay } from '../pix/PixDirector';
import { PixLoading } from '../pix/PixMoments';
import { EventBanner, EventCollectedLine, useHomeEvents } from '../components/EventBanner';
import { PushPrompt } from '../components/PushPrompt';
import { EmailVerificationBanner } from '../components/EmailVerification';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, sharedSlotOdds, type PackSlot } from '@pixpedia/shared';
import { api, errorMessage, type OpenResult, type PackType, type PacksResponse } from '../api';
import { PackCarousel, PackCarouselSkeleton, rememberPack } from '../components/PackCarousel';
import { FirstWeek } from '../components/economy/FirstWeek';
import { StreakBar, giftLabel } from '../components/economy/Streak';
import { HomeQuickBar } from '../components/HomeQuickBar';
import { WishlistGauge } from '../components/economy/Wishlist';
import { useFeature } from '../flags';
import { useSession } from '../session';
import { openPackState, resumeState } from './openPackState';
import { usePackClock } from '../packClock';
import { soonest, useLive } from '../useLive';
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
  // `null` pendant le chargement ; vide si la lecture a échoué.
  const [types, setTypes] = useState<PackType[] | null>(null);
  const [extraCost, setExtraCost] = useState(50);
  const economy = useFeature('FEATURE_ECONOMY');
  const multi = useFeature('FEATURE_SHOP_MULTI');
  // Clé du pack en train de s'ouvrir.
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const events = useHomeEvents();
  const stock = useLive<{ packs: PackSlot[] }>('/me/pack-stock', (d) =>
    soonest(d.packs.map((p) => p.nextAt)),
  );
  const loadTypes = () =>
    api<PacksResponse>('/packs').then(
      (r) => {
        setTypes(r.packs);
        setExtraCost(r.extraStandardPackShards);
      },
      () => setTypes((t) => t ?? []),
    );
  useEffect(() => {
    void loadTypes();
  }, []);
  if (!me) return null;
  const standard = types?.find((p) => p.code === 'standard');
  const packs: PackSlot[] = [
    {
      key: 'standard',
      code: 'standard',
      packTypeId: standard?.id ?? null,
      name: 'Pack standard',
      count: me.packsAvailable,
      nextAt: me.nextPackAt,
    },
    ...(stock.data?.packs ?? []),
  ];
  const ready = types !== null && (stock.data !== null || stock.failed);
  const failed = ready && (!standard || (stock.failed && !stock.data));

  // Une seule ouverture par clic : le pack et les boutons sont désactivés dès le premier
  // (les clés d'idempotence sont créées une fois, dans openPackState).
  /** Achat en éclats d'un pack standard : l'écran d'ouverture ne propose pas d'en rouvrir un. */
  const buy = (packTypeId: number, count: number) => {
    if (opening) return;
    setOpening('standard');
    rememberPack('standard');
    navigate('/ouverture', { state: openPackState(packTypeId, { count, useShards: true }) });
  };
  /** Ouvre `count` packs d'un type ; le serveur vérifie toujours le stock. */
  const open = (slot: PackSlot, count: number) => {
    if (opening || slot.packTypeId === null || count < 1) return;
    setOpening(slot.key);
    setOpenError(null);
    if (!slot.event) {
      rememberPack(slot.key);
      navigate('/ouverture', { state: openPackState(slot.packTypeId, { count }) });
      return;
    }
    // Pack d'événement : ouvert par sa propre route, puis révélé comme une reprise.
    api<{ openingId: number }>(`/events/${slot.event}/pack`, {
      method: 'POST',
      body: { idempotencyKey: crypto.randomUUID() },
    }).then(
      (r) => {
        rememberPack(slot.key);
        navigate('/ouverture', { state: resumeState([r.openingId]) });
      },
      (err) => {
        setOpening(null);
        setOpenError(errorMessage(err));
        stock.reload();
      },
    );
  };

  return (
    <section className="pack-home">
      <HomeQuickBar economy={economy} packs={packs} onOpen={open} />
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
      {ready ? (
        <PackCarousel
          slots={packs}
          max={me.packsMax}
          disabled={opening !== null}
          opening={opening}
          pulse={pulse}
          multi={multi}
          onOpen={open}
        />
      ) : (
        <PackCarouselSkeleton />
      )}
      {openError && (
        <p className="error" role="alert">
          {openError}
        </p>
      )}
      {failed && (
        <div className="pack-info" role="alert">
          <p className="error">Certains packs n’ont pas pu être chargés.</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void loadTypes();
              stock.reload();
            }}
          >
            Réessayer
          </button>
        </div>
      )}
      <div className="pack-info">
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
                    disabled={me.shards < extraCost * n || opening !== null}
                    onClick={() => buy(standard.id, n)}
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

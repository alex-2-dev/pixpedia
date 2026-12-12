import { PixLoading } from '../../pix/PixMoments';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { tradeIssues, type Rarity } from '@pixpedia/shared';
import {
  api,
  ApiError,
  errorMessage,
  type GiftsView,
  type TradeCard,
  type TradeView,
  type TradesView,
} from '../../api';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { CardGrid } from '../../components/CardGrid';
import { CardZoom } from '../../components/CardZoom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CommunityNav } from '../../components/community/CommunityNav';
import { useGridCardWidth } from '../../useCardWidth';
import { PlayerLink } from '../../components/community/PlayerLink';
import { useFeature } from '../../flags';

const STATUS_TEXT: Record<TradeView['status'], string> = {
  pending: 'En attente',
  accepted: 'Échange fait',
  declined: 'Refusé',
  cancelled: 'Annulé',
  expired: 'Expiré',
  failed: 'Échoué (carte plus disponible)',
};

const left = (s: string) => {
  const h = Math.max(0, Math.round((new Date(s).getTime() - Date.now()) / 3_600_000));
  return h >= 1 ? `encore ${h} h` : 'expire bientôt';
};

/**
 * Cartes d'une offre, à la taille du classeur (retours B5) ; un clic ou un appui ouvre la carte
 * en grand.
 */
export function Cards({ cards, testId }: { cards: TradeCard[]; testId?: string }) {
  const width = useGridCardWidth(150);
  const [zoom, setZoom] = useState<TradeCard | null>(null);
  return (
    <>
      <CardGrid width={width} className="trade-cards" testId={testId}>
        {cards.map((c, i) => (
          <li key={`${c.cardId}-${i}`} className="card-cell">
            <Card data={toCardData(c)} width={width} onActivate={() => setZoom(c)} />
          </li>
        ))}
      </CardGrid>
      {zoom && <CardZoom card={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}

/**
 * Confirmation renforcée (anti-fraude, 04/12) : céder une carte Boss ou plus (réglage
 * `trades.confirmFromRarity`) demande de retaper le pseudo de l'autre joueur. Le serveur donne
 * le jeton et refuse une confirmation trop rapide.
 */
export function ConfirmTrade({
  partner,
  given,
  pending,
  error,
  onConfirm,
  onCancel,
  gift = false,
}: {
  gift?: boolean;
  partner: string;
  given: TradeCard[];
  pending: boolean;
  error: string | null;
  onConfirm: (username: string) => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState('');
  const ok = typed.trim().toLowerCase() === partner.toLowerCase();
  return (
    <ConfirmDialog
      title={gift ? 'Confirmer le don' : 'Confirmer l’échange'}
      confirmLabel={gift ? 'Offrir mes cartes' : 'Céder mes cartes'}
      pending={pending || !ok}
      onConfirm={() => ok && onConfirm(typed)}
      onCancel={onCancel}
    >
      <p>
        Tu {gift ? 'offres' : 'cèdes'} à {partner} :
      </p>
      <ul className="small" data-testid="trade-confirm-given">
        {given.map((c, i) => (
          <li key={`${c.cardId}-${i}`}>
            {c.name} ({c.rarityLabel})
          </li>
        ))}
      </ul>
      <p className="small muted">
        Pixpedia ne te demandera jamais d’accepter un échange en dehors du jeu.{' '}
        {gift ? 'Un don fait ne s’annule pas.' : 'Un échange fait ne s’annule pas.'}
      </p>
      <label className="field">
        <span className="px-label">Retape « {partner} » pour confirmer</span>
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && ok && !pending && onConfirm(typed)}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          data-testid="trade-confirm-username"
        />
      </label>
      {error && <p className="error small">{error}</p>}
    </ConfirmDialog>
  );
}

function TradeRow({ t, reload }: { t: TradeView; reload: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [ask, setAsk] = useState<{ confirm: string; partner: string } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const act = (action: 'accept' | 'close', body?: { confirm: string; username: string }) => {
    setPending(true);
    setError(null);
    setAskError(null);
    api(`/trades/${t.id}/${action}`, { method: 'POST', body })
      .then(
        () => {
          setAsk(null);
          reload();
        },
        (err) => {
          // Au-dessus du seuil, le serveur demande une confirmation (jeton neuf).
          if (err instanceof ApiError && err.code === 'trade_confirm_required') {
            setAsk({ confirm: String(err.body.confirm), partner: String(err.body.partner) });
          } else if (body) setAskError(errorMessage(err));
          else setError(errorMessage(err));
        },
      )
      .finally(() => setPending(false));
  };
  // Vu de mon côté : « je donne » et « je reçois ».
  const mine = t.outgoing ? t.give : t.take;
  const theirs = t.outgoing ? t.take : t.give;
  const other = t.outgoing ? t.to : t.from;
  return (
    <li className="panel trade" data-testid={`trade-${t.id}`}>
      <header className="trade-head">
        <span>
          {t.outgoing ? 'Proposé à ' : 'Proposé par '}
          <PlayerLink username={other} />
        </span>
        <span className="px-label muted">
          {t.status === 'pending' ? left(t.expiresAt) : STATUS_TEXT[t.status]}
        </span>
      </header>
      <div className="trade-sides">
        <div>
          <span className="px-label muted">Tu donnes</span>
          <Cards cards={mine} />
        </div>
        <span className="trade-arrow" aria-hidden="true">
          ⇄
        </span>
        <div>
          <span className="px-label muted">Tu reçois</span>
          <Cards cards={theirs} />
        </div>
      </div>
      {t.status === 'pending' && (
        <div className="friend-actions">
          {!t.outgoing && (
            <button
              type="button"
              className="btn btn-small"
              disabled={pending}
              onClick={() => act('accept')}
              data-testid="trade-accept"
            >
              Accepter
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={pending}
            onClick={() => act('close')}
          >
            {t.outgoing ? 'Annuler' : 'Refuser'}
          </button>
        </div>
      )}
      {error && <p className="error small">{error}</p>}
      {ask && (
        <ConfirmTrade
          partner={ask.partner}
          given={mine}
          pending={pending}
          error={askError}
          onConfirm={(username) => act('accept', { confirm: ask.confirm, username })}
          onCancel={() => setAsk(null)}
        />
      )}
    </li>
  );
}

/**
 * Échanges (lot 6, §5.8) : propositions reçues et envoyées, historique. On propose depuis le
 * profil d'un joueur (« Proposer un échange »).
 */
export function Trades() {
  const giftsOn = useFeature('FEATURE_GIFTS');
  const [view, setView] = useState<TradesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<TradesView>('/trades').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);
  if (error) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;
  const incoming = view.pending.filter((t) => !t.outgoing);
  const outgoing = view.pending.filter((t) => t.outgoing);
  return (
    <section className="friends trades-page" data-testid="trades">
      <header className="collection-head">
        <h1>Communauté</h1>
      </header>
      <CommunityNav />
      <p className="muted small">
        Carte contre carte, avec tes doublons libres : jamais ton dernier exemplaire ni une carte
        liée. {view.acceptedToday}/{view.rules.dailyLimit} échanges aujourd’hui. Pour proposer,
        ouvre le profil d’un joueur.
      </p>
      <h2 className="px-label profile-section">Reçus</h2>
      {incoming.length ? (
        <ul className="trade-list" data-testid="trades-incoming">
          {incoming.map((t) => (
            <TradeRow key={t.id} t={t} reload={load} />
          ))}
        </ul>
      ) : (
        <p className="muted small">Aucune proposition reçue.</p>
      )}
      <h2 className="px-label profile-section">Envoyés</h2>
      {outgoing.length ? (
        <ul className="trade-list" data-testid="trades-outgoing">
          {outgoing.map((t) => (
            <TradeRow key={t.id} t={t} reload={load} />
          ))}
        </ul>
      ) : (
        <p className="muted small">
          Aucune proposition en attente. <Link to="/amis">Trouve un joueur</Link> et ouvre son
          profil.
        </p>
      )}
      {view.history.length > 0 && (
        <>
          <h2 className="px-label profile-section">Historique</h2>
          <ul className="trade-list" data-testid="trades-history">
            {view.history.map((t) => (
              <TradeRow key={t.id} t={t} reload={load} />
            ))}
          </ul>
        </>
      )}
      {giftsOn && <GiftHistory />}
    </section>
  );
}

/** Dons envoyés et reçus, sous les échanges. */
export function GiftHistory() {
  const [view, setView] = useState<GiftsView | null>(null);
  useEffect(() => {
    api<GiftsView>('/gifts').then(setView, () => setView(null));
  }, []);
  if (!view) return null;
  return (
    <>
      <h2 className="px-label profile-section" id="dons">
        Dons
      </h2>
      <Link to="/dons/nouveau" className="btn btn-small" data-testid="gift-by-name">
        🎁 Offrir par pseudo
      </Link>
      {view.gifts.length ? (
        <ul className="trade-list" data-testid="gifts-history">
          {view.gifts.map((g) => (
            <li key={g.id} className="panel trade">
              <header className="trade-head">
                <span>
                  {g.team ? (
                    <>
                      Reçu de l’équipe Pixpedia
                      {g.reason ? <span className="muted"> · {g.reason}</span> : null}
                      {g.bound ? <span className="muted"> · cartes liées</span> : null}
                    </>
                  ) : (
                    <>
                      {g.outgoing ? 'Offert à ' : 'Reçu de '}
                      <PlayerLink username={g.outgoing ? g.to : g.from!} />
                    </>
                  )}
                </span>
                <span className="px-label muted">
                  {new Date(g.createdAt).toLocaleDateString('fr-FR')}
                </span>
              </header>
              <Cards cards={g.cards} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">
          Aucun don pour l’instant. Pour offrir une carte : le profil d’un joueur, la fiche d’une
          carte en double ou « Offrir par pseudo ».
        </p>
      )}
    </>
  );
}

type Side = 'give' | 'take';

/** Choix des cartes : clic = un exemplaire de plus (jusqu'au nombre disponible). */
export function Picker({
  cards,
  picked,
  onPick,
  testId,
}: {
  cards: TradeCard[];
  picked: number[];
  onPick: (c: TradeCard) => void;
  testId: string;
}) {
  const width = useGridCardWidth(150);
  const [zoom, setZoom] = useState<TradeCard | null>(null);
  if (!cards.length) return <p className="muted small">Aucun doublon échangeable.</p>;
  return (
    <>
      <CardGrid width={width} className="trade-picker" testId={testId}>
        {cards.map((c) => {
          const n = picked.filter((id) => id === c.copyId).length;
          return (
            <li key={c.copyId} className="card-cell">
              <div className="showcase-result trade-pick" aria-pressed={n > 0}>
                <Card data={toCardData(c)} width={width} onActivate={() => onPick(c)} />
                <span className="px-label muted">
                  {n > 0 ? `${n} / ` : ''}×{c.available}
                  {c.marked ? ' · à l’échange' : ''}
                </span>
                <button
                  type="button"
                  className="btn-link small"
                  onClick={() => setZoom(c)}
                  data-testid="trade-zoom"
                >
                  Voir en grand
                </button>
              </div>
            </li>
          );
        })}
      </CardGrid>
      {zoom && <CardZoom card={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}

/** Exemplaires demandés dans l'adresse, gardés seulement s'ils sont encore disponibles. */
function prefill(param: string | null, cards: TradeCard[], max: number) {
  const ids = (param ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].filter((id) => cards.some((c) => c.copyId === id)).slice(0, max);
}

/** Nouvelle proposition à un joueur : ses doublons contre les miens. */
export function TradeNew() {
  const { username = '' } = useParams();
  // Proposition préremplie depuis la bourse : `?donner=…&recevoir=…` (exemplaires).
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const [mine, setMine] = useState<TradeCard[] | null>(null);
  const [theirs, setTheirs] = useState<TradeCard[] | null>(null);
  const [rules, setRules] = useState<TradesView['rules'] | null>(null);
  const [picked, setPicked] = useState<Record<Side, number[]>>({ give: [], take: [] });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    Promise.all([
      api<{ cards: TradeCard[] }>('/trades/tradeable'),
      api<{ cards: TradeCard[] }>(`/trades/tradeable/${encodeURIComponent(username)}`),
      api<TradesView>('/trades'),
    ]).then(
      ([a, b, t]) => {
        setMine(a.cards);
        setTheirs(b.cards);
        setRules(t.rules);
        setPicked({
          give: prefill(search.get('donner'), a.cards, t.rules.maxCardsPerSide),
          take: prefill(search.get('recevoir'), b.cards, t.rules.maxCardsPerSide),
        });
      },
      (err) => setError(errorMessage(err)),
    );
    // Le préremplissage ne se relit qu'à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username]);

  const rarityOf = useMemo(() => {
    const all = new Map<number, Rarity>();
    for (const c of [...(mine ?? []), ...(theirs ?? [])]) all.set(c.copyId!, c.rarity as Rarity);
    return (id: number) => all.get(id)!;
  }, [mine, theirs]);

  if (error && !mine) return <p className="error">{error}</p>;
  if (!mine || !theirs || !rules) return <PixLoading />;

  const pick = (side: Side) => (c: TradeCard) =>
    setPicked((p) => {
      const n = p[side].filter((id) => id === c.copyId).length;
      // Un clic de plus sur une carte au maximum la retire entièrement.
      if (n >= (c.available ?? 1) || p[side].length >= rules.maxCardsPerSide) {
        return { ...p, [side]: p[side].filter((id) => id !== c.copyId) };
      }
      return { ...p, [side]: [...p[side], c.copyId!] };
    });
  const issues = tradeIssues({ ...rules }, picked.give.map(rarityOf), picked.take.map(rarityOf));
  const cardsOf = (side: Side) =>
    picked[side].map((id) => (side === 'give' ? mine : theirs).find((c) => c.copyId === id)!);

  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      await api('/trades', {
        method: 'POST',
        body: { to: username, give: picked.give, take: picked.take },
      });
      navigate('/echanges');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="friends trades-page" data-testid="trade-new">
      <header className="collection-head">
        <h1>Échange avec {username}</h1>
      </header>
      <div className="panel trade-summary" data-testid="trade-summary">
        <div className="trade-sides">
          <div>
            <span className="px-label muted">Tu donnes</span>
            <Cards cards={cardsOf('give')} />
          </div>
          <span className="trade-arrow" aria-hidden="true">
            ⇄
          </span>
          <div>
            <span className="px-label muted">Tu reçois</span>
            <Cards cards={cardsOf('take')} />
          </div>
        </div>
        {picked.give.length > 0 && picked.take.length > 0 && issues.length > 0 && (
          <ul className="error small">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
        {error && <p className="error">{error}</p>}
        <button
          type="button"
          className="btn"
          disabled={pending || issues.length > 0}
          onClick={() => void submit()}
          data-testid="trade-submit"
        >
          Proposer l’échange
        </button>
        <p className="muted small">
          {rules.maxCardsPerSide} cartes au plus de chaque côté ; les raretés les plus hautes des
          deux côtés doivent être proches. La proposition expire au bout de {rules.expiryHours} h.
        </p>
      </div>
      <div className="panel friends-block">
        <h2 className="px-label profile-section">Tes doublons</h2>
        <Picker cards={mine} picked={picked.give} onPick={pick('give')} testId="trade-mine" />
      </div>
      <div className="panel friends-block">
        <h2 className="px-label profile-section">Les doublons de {username}</h2>
        <Picker cards={theirs} picked={picked.take} onPick={pick('take')} testId="trade-theirs" />
      </div>
    </section>
  );
}

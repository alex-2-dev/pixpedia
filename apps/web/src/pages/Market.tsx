import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RARITY_KEYS, marketFee, priceIssue, type Rarity } from '@pixpedia/shared';
import {
  api,
  errorMessage,
  type MarketListing,
  type MarketPage,
  type MyMarket,
  type TradeCard,
} from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { RARITY_STYLE } from '../card/types';
import { PlayerLink } from '../components/community/PlayerLink';
import { SearchField } from '../components/ListControls';
import { useFlagOn } from '../flags';

const TABS = [
  ['acheter', 'Acheter'],
  ['vendre', 'Vendre'],
  ['ventes', 'Mes ventes'],
  ['coins', 'Coins'],
] as const;
type Tab = (typeof TABS)[number][0];

const SORTS = [
  ['recent', 'Récentes'],
  ['price', 'Prix croissant'],
  ['priceDesc', 'Prix décroissant'],
  ['rarity', 'Rareté'],
] as const;

const STATUS_TEXT = {
  active: 'En vente',
  sold: 'Vendue',
  cancelled: 'Retirée',
  expired: 'Expirée',
} as const;

const coinsText = (n: number) => `${n.toLocaleString('fr-FR')} coin${n > 1 ? 's' : ''}`;

function Coins({ n }: { n: number }) {
  return (
    <span className="px-label market-coins" data-testid="market-coins">
      ● {n.toLocaleString('fr-FR')}
    </span>
  );
}

function Buy({ onCoins }: { onCoins: (n: number) => void }) {
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const rarity = (params.get('rarete') ?? '') as Rarity | '';
  const sort = params.get('tri') ?? 'recent';
  const [page, setPage] = useState<MarketPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<MarketListing | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const set = (k: string, v: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );
  const load = useCallback(
    (signal?: AbortSignal) => {
      const q = new URLSearchParams({ sort });
      if (search) q.set('search', search);
      if (rarity) q.set('rarity', rarity);
      api<MarketPage>(`/market?${q}`, { signal }).then(
        (r) => {
          setPage(r);
          onCoins(r.coins);
        },
        (err) => {
          if (!(err instanceof DOMException)) setError(errorMessage(err));
        },
      );
    },
    [search, rarity, sort, onCoins],
  );
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const buy = (l: MarketListing) =>
    api<{ coins: number }>(`/market/listings/${l.listingId}/buy`, { method: 'POST' }).then(
      (r) => {
        setConfirm(null);
        setDone(`${l.name} est dans ton classeur.`);
        onCoins(r.coins);
        load();
      },
      (err) => {
        setConfirm(null);
        setError(errorMessage(err));
      },
    );

  return (
    <>
      <div className="market-filters">
        <SearchField value={search} onChange={(v) => set('q', v)} label="Chercher une carte" />
        <select value={rarity} onChange={(e) => set('rarete', e.target.value)} aria-label="Rareté">
          <option value="">Toutes les raretés</option>
          {[...RARITY_KEYS].reverse().map((r) => (
            <option key={r} value={r}>
              {RARITY_STYLE[r].label}
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => set('tri', e.target.value)} aria-label="Tri">
          {SORTS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {done && <p className="success">{done}</p>}
      {error && <p className="error">{error}</p>}
      {!page ? (
        <p className="muted">Chargement…</p>
      ) : !page.listings.length ? (
        <p className="muted">Aucune carte en vente pour l’instant.</p>
      ) : (
        <ul className="market-grid" data-testid="market-listings">
          {page.listings.map((l) => (
            <li key={l.listingId} className="market-item">
              <Card data={toCardData(l)} width={120} specialBack />
              <span className="px-label market-price">{coinsText(l.price)}</span>
              <span className="muted small">
                par {l.seller && <PlayerLink username={l.seller} />}
              </span>
              {l.mine ? (
                <span className="px-label muted">Ton annonce</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={page.coins < l.price}
                  onClick={() => setConfirm(l)}
                  data-testid="market-buy"
                >
                  Acheter
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirm && (
        <div
          className="share-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmer l’achat"
        >
          <div className="share-box panel" data-testid="market-confirm">
            <Card data={toCardData(confirm)} width={160} />
            <p>
              Acheter <strong>{confirm.name}</strong> pour{' '}
              <strong>{coinsText(confirm.price)}</strong> ?
            </p>
            <div className="friend-actions">
              <button type="button" className="btn" onClick={() => void buy(confirm)}>
                Confirmer l’achat
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Sell() {
  const [cards, setCards] = useState<TradeCard[] | null>(null);
  const [rules, setRules] = useState<MyMarket['rules'] | null>(null);
  const [picked, setPicked] = useState<TradeCard | null>(null);
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([
      api<{ cards: TradeCard[] }>('/market/sellable'),
      api<MyMarket>('/market/mine'),
    ]).then(
      ([s, m]) => {
        setCards(s.cards);
        setRules(m.rules);
      },
      (err) => setError(errorMessage(err)),
    );
  }, []);
  useEffect(load, [load]);
  if (!cards || !rules)
    return error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>;

  const n = Number(price);
  const issue = picked && price ? priceIssue(rules, picked.rarity as Rarity, n) : null;
  const submit = () =>
    api('/market/listings', { method: 'POST', body: { copyId: picked!.copyId, price: n } }).then(
      () => {
        setDone(`${picked!.name} est en vente pour ${coinsText(n)}.`);
        setPicked(null);
        setPrice('');
        load();
      },
      (err) => setError(errorMessage(err)),
    );

  return (
    <>
      <p className="muted small">
        Tes doublons libres seulement : jamais ton dernier exemplaire ni une carte liée. La carte
        quitte ton classeur pendant la vente ({rules.listingDays} jours au plus) et revient si
        personne ne l’achète. Taxe de {rules.feePercent} % retirée à la vente.
      </p>
      {done && <p className="success">{done}</p>}
      {error && <p className="error">{error}</p>}
      {picked && (
        <div className="panel market-sell" data-testid="market-sell">
          <Card data={toCardData(picked)} width={120} />
          <div className="profile-edit-block">
            <strong>{picked.name}</strong>
            <label className="field">
              <span className="px-label profile-section">Prix en coins</span>
              <input
                type="number"
                inputMode="numeric"
                min={rules.minPrice[picked.rarity as Rarity]}
                max={rules.maxPrice}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                data-testid="market-price"
              />
            </label>
            <span className="muted small">
              Minimum {coinsText(rules.minPrice[picked.rarity as Rarity])} pour cette rareté.
              {price && !issue && ` Tu toucheras ${coinsText(n - marketFee(rules, n))}.`}
            </span>
            {issue && <span className="error small">{issue}</span>}
            <div className="friend-actions">
              <button
                type="button"
                className="btn"
                disabled={!price || !!issue}
                onClick={() => void submit()}
                data-testid="market-list"
              >
                Mettre en vente
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setPicked(null)}>
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
      {!cards.length ? (
        <p className="muted">
          Aucun doublon à vendre. Ouvre des packs : les doublons libres arrivent vite.
        </p>
      ) : (
        <ul className="showcase-results" data-testid="market-sellable">
          {cards.map((c) => (
            <li key={c.copyId}>
              <div
                className="showcase-result trade-pick"
                aria-pressed={picked?.copyId === c.copyId}
              >
                <Card
                  data={toCardData(c)}
                  width={88}
                  onActivate={() => {
                    setPicked(c);
                    setPrice(String(rules.minPrice[c.rarity as Rarity]));
                  }}
                />
                <span className="px-label muted">×{c.available}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Mine({ onCoins }: { onCoins: (n: number) => void }) {
  const [view, setView] = useState<MyMarket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<MyMarket>('/market/mine').then(
      (r) => {
        setView(r);
        onCoins(r.coins);
      },
      (err) => setError(errorMessage(err)),
    );
  }, [onCoins]);
  useEffect(load, [load]);
  if (!view) return error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>;
  const cancel = (id: number) =>
    api(`/market/listings/${id}`, { method: 'DELETE' }).then(load, (err) =>
      setError(errorMessage(err)),
    );
  const row = (l: MarketListing, action?: React.ReactNode) => (
    <li key={l.listingId} className="market-row">
      <Card data={toCardData(l)} width={64} />
      <span className="market-row-text">
        <strong>{l.name}</strong>
        <span className="px-label muted">
          {STATUS_TEXT[l.status]} · {coinsText(l.price)}
          {l.status === 'sold' && l.fee !== null ? ` · reçu ${coinsText(l.price - l.fee)}` : ''}
        </span>
      </span>
      {action}
    </li>
  );
  return (
    <>
      {error && <p className="error">{error}</p>}
      <p className="px-label muted">
        {view.active.length}/{view.rules.maxActive} annonces · {view.listedToday}/
        {view.rules.dailyListings} mises en vente aujourd’hui
      </p>
      <h2 className="px-label profile-section">En vente</h2>
      {view.active.length ? (
        <ul className="market-rows" data-testid="market-active">
          {view.active.map((l) =>
            row(
              l,
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void cancel(l.listingId)}
              >
                Retirer
              </button>,
            ),
          )}
        </ul>
      ) : (
        <p className="muted small">Rien en vente.</p>
      )}
      {view.history.length > 0 && (
        <>
          <h2 className="px-label profile-section">Historique des ventes</h2>
          <ul className="market-rows" data-testid="market-history">
            {view.history.map((l) => row(l))}
          </ul>
        </>
      )}
      {view.bought.length > 0 && (
        <>
          <h2 className="px-label profile-section">Achats</h2>
          <ul className="market-rows">
            {view.bought.map((l) => row({ ...l, status: 'sold', fee: null }))}
          </ul>
        </>
      )}
    </>
  );
}

interface CoinOffer {
  id: string;
  coins: number;
  priceEur: number;
}

/**
 * Achat de coins. Aucun paiement n'est branché : en **mode test**, les admins créditent
 * gratuitement (journal des coins et de modération) ; les joueurs voient les offres seulement.
 */
function BuyCoins({ onCoins }: { onCoins: (n: number) => void }) {
  const [data, setData] = useState<{ offers: CoinOffer[]; testMode: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    api<{ offers: CoinOffer[]; testMode: boolean }>('/coins/offers').then(setData, (err) =>
      setError(errorMessage(err)),
    );
  }, []);
  if (!data) return error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>;
  const buy = (o: CoinOffer) => {
    setPending(true);
    setError(null);
    api<{ coins: number; credited: number }>('/coins/buy', {
      method: 'POST',
      body: { offerId: o.id },
    })
      .then(
        (r) => {
          onCoins(r.coins);
          setDone(`+${coinsText(r.credited)} crédités (mode test, gratuit).`);
        },
        (err) => setError(errorMessage(err)),
      )
      .finally(() => setPending(false));
  };
  const eur = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  return (
    <>
      <p className="panel small market-test" data-testid="coins-test-note">
        {data.testMode
          ? 'Mode test : aucun paiement, les coins sont crédités gratuitement. Réservé à l’équipe, inscrit au journal.'
          : 'L’achat de coins arrive bientôt.'}
      </p>
      {done && <p className="success">{done}</p>}
      {error && <p className="error">{error}</p>}
      <ul className="coin-offers" data-testid="coin-offers">
        {data.offers.map((o) => (
          <li key={o.id} className="panel">
            <span className="px-label market-price">● {o.coins.toLocaleString('fr-FR')}</span>
            <span className="muted small">{eur(o.priceEur)} (prix prévu)</span>
            <button
              type="button"
              className="btn btn-small"
              disabled={!data.testMode || pending}
              onClick={() => buy(o)}
              data-testid={`coins-buy-${o.id}`}
            >
              {data.testMode ? 'Créditer (test)' : 'Bientôt'}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Marché (§17.5) : vente de doublons libres entre joueurs, en coins, avec taxe. Derrière
 * `FEATURE_MARKET` : fermé aux joueurs tant qu'il n'est pas ouvert, visible des admins.
 */
export function Market() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('onglet'))?.[0] ?? 'acheter') as Tab;
  const [coins, setCoins] = useState<number | null>(null);
  const open = useFlagOn('FEATURE_MARKET');
  return (
    <section className="friends market" data-testid="market">
      <header className="collection-head">
        <h1>Marché</h1>
        {coins !== null && <Coins n={coins} />}
      </header>
      {!open && (
        <p className="panel muted small" data-testid="market-admin-note">
          Marché fermé aux joueurs : tu le vois parce que tu es admin. Ouvre-le dans le back-office
          (Lots et réglages) quand il est prêt.
        </p>
      )}
      <nav className="segmented" aria-label="Marché">
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setParams(t === 'acheter' ? {} : { onglet: t }, { replace: true })}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === 'acheter' && <Buy onCoins={setCoins} />}
      {tab === 'vendre' && <Sell />}
      {tab === 'ventes' && <Mine onCoins={setCoins} />}
      {tab === 'coins' && <BuyCoins onCoins={setCoins} />}
      <p className="muted small">
        Les coins ne se retirent jamais en euros. <Link to="/cgu">Règles du jeu</Link>.
      </p>
    </section>
  );
}

import { PixLoading } from '../pix/PixMoments';
import { useFeature } from '../flags';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatRemaining, SHOP_CATEGORIES, type SetType } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { ResetButton, SearchField } from '../components/ListControls';
import { BoundShopAisle } from '../components/cosmetics/BoundShopAisle';
import { PackArt } from '../features/pack-opening/PackStack';
import { useSession } from '../session';
import { useListState } from '../useListState';
import { openPackState } from './openPackState';
import '../features/pack-opening/opening.css';

interface ShopPack {
  id: number;
  code: string;
  name: string;
  category: SetType;
  cost: number;
  size: number;
  set: { type: SetType; key: string; name: string; total: number; owned: number };
}
interface ShopResponse {
  shards: number;
  featured: string[];
  packs: ShopPack[];
  /** Boutique en rotation (01/11, `FEATURE_SHOP_ROTATION`) : sinon tous les rayons. */
  rotation?: {
    weekly: string[];
    daily: { code: string; discount: number; cost: number }[];
    dayEndsAt: string;
    weekEndsAt: string;
  } | null;
}

/** Couleur de chaque rayon (bordure et bandes du pack). */
const ACCENT: Record<SetType, string> = {
  decade: '#FF8A3D',
  year: '#FF8A3D',
  genre: '#3D8BFF',
  theme: '#A05CFF',
  platform: '#4FE3D1',
  franchise: '#FF4FB0',
  developer: '#3FB27F',
  publisher: '#3FB27F',
};

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Achat de plusieurs packs d'un coup (retour #13) : chaque pack reste payé et tiré à part. */
const QUANTITIES = [1, 5, 10] as const;

function PackTile({
  pack,
  shards,
  qty,
  pending,
  onBuy,
  deal,
}: {
  pack: ShopPack;
  shards: number;
  qty: number;
  pending: boolean;
  onBuy: () => void;
  /** Pack du jour : remise et prix remisé. */
  deal?: { discount: number; cost: number };
}) {
  const label = pack.name.replace(/^Pack /, '');
  const unit = deal?.cost ?? pack.cost;
  const total = unit * qty;
  const affordable = shards >= total;
  return (
    <li
      className={`panel shop-pack${deal ? ' is-deal' : ''}`}
      style={{ '--pack-accent': ACCENT[pack.category] } as CSSProperties}
      data-testid={`shop-pack-${pack.code}`}
    >
      {deal && (
        <span className="shop-deal-badge" data-testid="shop-deal">
          −{deal.discount} %
        </span>
      )}
      <div className="shop-pack-art" aria-hidden="true">
        <div className="shop-pack-scale">
          <PackArt label={`${label.toUpperCase()} · 5 CARTES`} />
        </div>
      </div>
      <div className="shop-pack-info">
        <Link
          to={`/sets/${pack.set.type}/${encodeURIComponent(pack.set.key)}`}
          className="shop-pack-name"
        >
          {label}
        </Link>
        <span className="px-label muted">{pack.size.toLocaleString('fr-FR')} cartes</span>
        <span className="px-label muted" title="Cartes du set dans ton codex">
          Codex {pack.set.owned}/{pack.set.total}
        </span>
        <button
          type="button"
          className="btn btn-small"
          disabled={!affordable || pending}
          onClick={onBuy}
          aria-label={
            qty > 1
              ? `Ouvrir ${qty} ${pack.name} pour ${total} éclats`
              : `Ouvrir le ${pack.name} pour ${total} éclats`
          }
        >
          {qty > 1 && `×${qty} · `}◆ {total.toLocaleString('fr-FR')}
        </button>
        {deal && (
          <s className="px-label muted shop-deal-old">
            ◆ {(pack.cost * qty).toLocaleString('fr-FR')}
          </s>
        )}
      </div>
    </li>
  );
}

/**
 * Boutique d'éclats (spec §5.5) : un pack par set assez grand, rangé par rayon, avec la
 * progression du joueur dans le set et les packs « À la une » de la semaine. Les éclats se
 * gagnent en jouant (jamais achetés) : les cartes de ces packs restent libres.
 */
export function Shop() {
  const navigate = useNavigate();
  const { me } = useSession();
  const list = useListState('shop');
  const { state, update } = list;
  const [data, setData] = useState<ShopResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [qty, setQty] = useState<number>(1);
  // Horloge des comptes à rebours (packs du jour, de la semaine), mise à jour chaque seconde.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  // Achat par 5 ou 10 (`FEATURE_SHOP_MULTI`, retour #13) : un à la fois si le lot est coupé.
  const multi = useFeature('FEATURE_SHOP_MULTI');
  const boundShop = useFeature('FEATURE_BOUND_SHOP');

  useEffect(() => {
    api<ShopResponse>('/shop').then(setData, (err) => setError(errorMessage(err)));
  }, []);

  const shards = me?.shards ?? 0;
  // Plafond de la semaine : on ne propose pas plus de packs qu'il n'en reste.
  const weekLeft = me?.economy?.shop
    ? Math.max(0, me.economy.shop.limit - me.economy.shop.packs)
    : Infinity;
  const quantity = multi ? Math.min(qty, Math.max(1, weekLeft)) : 1;
  const visible = useMemo(() => {
    if (!data) return [];
    const q = fold(state.q ?? '');
    return data.packs.filter(
      (p) => (!q || fold(p.name).includes(q)) && (!state.missing || p.set.owned < p.set.total),
    );
  }, [data, state.q, state.missing]);

  const buy = (pack: ShopPack) => {
    if (!me) {
      navigate('/connexion');
      return;
    }
    if (pending) return;
    setPending(true);
    navigate('/ouverture', { state: openPackState(pack.id, { paid: true, count: quantity }) });
  };

  const rotation = data?.rotation ?? null;
  const byCode = (codes: string[]) =>
    codes.flatMap((c) => data?.packs.find((p) => p.code === c) ?? []);
  const tiles = (packs: ShopPack[]) => (
    <ul className="shop-grid">
      {packs.map((p) => (
        <PackTile
          key={p.id}
          pack={p}
          shards={shards}
          qty={quantity}
          pending={pending}
          onBuy={() => buy(p)}
          deal={rotation?.daily.find((d) => d.code === p.code)}
        />
      ))}
    </ul>
  );

  const filtered = Boolean(state.q || state.missing);
  const featured = data
    ? data.featured.map((c) => visible.find((p) => p.code === c)).filter((p) => p !== undefined)
    : [];

  return (
    <section className="shop">
      <header className="collection-head">
        <h1>Boutique</h1>
        {me && (
          <span className="px-label shards" data-testid="shop-shards">
            ◆ {shards} éclats
            {me.economy?.shop && (
              <span className="muted" data-testid="shop-week">
                {' '}
                · {me.economy.shop.packs}/{me.economy.shop.limit} packs cette semaine
              </span>
            )}
          </span>
        )}
      </header>
      <p className="muted">
        5 cartes tirées dans un seul set, avec les mêmes taux de drop que le pack standard. Les
        éclats se gagnent en transformant tes doublons ; les cartes obtenues sont libres.
      </p>

      {rotation && (
        <p className="muted small" data-testid="shop-rotation-note">
          Chaque jour, 3 packs en promo ; chaque lundi, une nouvelle sélection de la semaine.
        </p>
      )}
      {!rotation && (
        <div className="filters filters-2" role="search">
          <SearchField
            label="Chercher un pack (zelda, ps1, horreur…)"
            value={state.q ?? ''}
            onChange={(q) => update({ q: q || undefined })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={state.missing ?? false}
              onChange={(e) => update({ missing: e.target.checked || undefined })}
            />
            Packs où il me manque des cartes
          </label>
        </div>
      )}
      <div className="filters-chips">
        {!rotation && <ResetButton disabled={list.isDefault} onReset={list.reset} />}
        {multi && (
          <span className="shop-qty" role="group" aria-label="Nombre de packs à acheter">
            {QUANTITIES.map((n) => (
              <button
                key={n}
                type="button"
                className={`btn btn-small${quantity === n ? '' : ' btn-ghost'}`}
                aria-pressed={quantity === n}
                disabled={n > weekLeft && n > 1}
                onClick={() => setQty(n)}
                data-testid={`shop-qty-${n}`}
              >
                ×{n}
              </button>
            ))}
          </span>
        )}
        {data && !rotation && (
          <span className="px-label muted" data-testid="shop-count">
            {visible.length} pack{visible.length > 1 ? 's' : ''}
          </span>
        )}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <PixLoading />}

      {rotation ? (
        <>
          <section className="shop-aisle shop-daily" aria-labelledby="aisle-daily">
            <h2 id="aisle-daily">
              Packs du jour{' '}
              <span className="px-label muted">
                nouveaux dans {formatRemaining(Date.parse(rotation.dayEndsAt) - clock)}
              </span>
            </h2>
            {tiles(byCode(rotation.daily.map((d) => d.code)))}
          </section>
          <section className="shop-aisle" aria-labelledby="aisle-weekly">
            <h2 id="aisle-weekly">
              Packs de la semaine{' '}
              <span className="px-label muted">
                renouvelés dans {formatRemaining(Date.parse(rotation.weekEndsAt) - clock)}
              </span>
            </h2>
            {tiles(byCode(rotation.weekly))}
          </section>
        </>
      ) : (
        <>
          {featured.length > 0 && (
            <section className="shop-aisle shop-featured" aria-labelledby="aisle-featured">
              <h2 id="aisle-featured">À la une cette semaine</h2>
              {tiles(featured)}
            </section>
          )}
          {SHOP_CATEGORIES.map((cat) => {
            const packs = visible.filter((p) => cat.types.includes(p.category));
            if (!packs.length) return null;
            return (
              <section
                key={cat.label}
                className="shop-aisle"
                aria-labelledby={`aisle-${cat.label}`}
              >
                <h2 id={`aisle-${cat.label}`}>
                  {cat.label} <span className="px-label muted">{packs.length}</span>
                </h2>
                {tiles(packs)}
              </section>
            );
          })}
        </>
      )}
      {data && visible.length === 0 && (
        <p className="muted">
          {filtered ? 'Aucun pack ne correspond.' : 'Aucun pack pour l’instant.'}
        </p>
      )}
      {me && boundShop && <BoundShopAisle />}
    </section>
  );
}

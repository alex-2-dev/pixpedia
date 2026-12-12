import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SHOP_OFFER_KINDS, SHOP_OFFER_KIND_LABELS, formatEuros } from '@pixpedia/shared';
import { api, errorMessage, type OctetsOffer, type PaymentsView } from '../api';
import { CheckoutDialog } from '../components/CheckoutDialog';
import { Avatar } from '../components/community/Avatar';
import { DecorBackOf, FramedAvatar, ProfileBackdrop } from '../components/cosmetics/ShopLooks';
import { useFeature } from '../flags';
import { Pix } from '../pix/Pix';
import { PixLoading } from '../pix/PixMoments';

/**
 * Boutique d'Octets (chantier B) : lots d'Octets payés par carte (Stripe Checkout, formulaire
 * intégré au site, ou page de Stripe sans clé publique), puis objets FIXES achetés en Octets (tenues de Pix hors saison, titres). Jamais de
 * pack, jamais de hasard, rien de revendable, aucune conversion.
 */
export function Octets() {
  const [params] = useSearchParams();
  const [view, setView] = useState<PaymentsView | null>(null);
  const plusOn = useFeature('FEATURE_SUBSCRIPTION');
  const [offers, setOffers] = useState<OctetsOffer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    params.get('annule') ? 'Paiement annulé : rien n’a été débité.' : null,
  );
  const [busy, setBusy] = useState(false);
  const [birth, setBirth] = useState('');
  const [waiver, setWaiver] = useState(false);
  const [parental, setParental] = useState(false);
  const [paying, setPaying] = useState<{
    title: string;
    clientSecret: string;
    publishableKey: string;
  } | null>(null);

  const load = useCallback(
    () =>
      Promise.all([
        api<PaymentsView>('/payments/me'),
        api<{ octets: number; offers: OctetsOffer[] }>('/octets/offers'),
      ]).then(
        ([v, o]) => {
          setView(v);
          setOffers(o.offers);
        },
        (err) => setError(errorMessage(err)),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !view) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;

  const needsConsent = (view.minor || view.groupMinor) && !view.parentalConsent;
  const saveBirth = async () => {
    setBusy(true);
    try {
      await api('/payments/birth-month', { method: 'POST', body: { birthMonth: birth } });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const buy = async (bundle: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<
        { url: string } | { url?: undefined; clientSecret: string; publishableKey: string }
      >('/payments/checkout', {
        method: 'POST',
        body: { bundle, withdrawalWaiver: waiver, parentalConsent: parental },
      });
      // Aucune donnée bancaire ne passe par le jeu : formulaire Stripe dans le site, ou page
      // hébergée par Stripe (repli sans clé publique).
      if (r.url !== undefined) return window.location.assign(r.url);
      const b = view?.bundles.find((x) => x.code === bundle);
      setPaying({
        title: b
          ? `${b.octets.toLocaleString('fr-FR')} Octets · ${formatEuros(b.cents)}`
          : 'Paiement',
        clientSecret: r.clientSecret,
        publishableKey: r.publishableKey,
      });
      setBusy(false);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  const spend = async (code: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/octets/offers/${code}`, { method: 'POST' });
      setNotice('C’est à toi : retrouve-le dans ton profil ou dans « Mon Pix ».');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="octets" data-testid="octets-page">
      {paying && (
        <CheckoutDialog
          {...paying}
          onClose={() => {
            setPaying(null);
            setNotice('Paiement abandonné : rien n’a été débité.');
          }}
        />
      )}
      <header className="collection-head">
        <h1>Octets</h1>
        <p className="px-label">
          Solde :{' '}
          <strong data-testid="octets-balance">{view.octets.toLocaleString('fr-FR')}</strong> Octets
        </p>
      </header>
      <p className="muted small">
        Les Octets achètent des objets fixes (tenues de Pix hors saison, titres, avatars, cadres,
        fonds de profil, dos de carte) : aucun hasard, aucun pack, rien de revendable. Ils ne se
        convertissent jamais en euros, en éclats ou en autre chose, et ne se donnent pas à un autre
        joueur.
      </p>
      {notice && (
        <p className="panel" role="status">
          {notice}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {view.blocked && (
        <p className="panel error" role="alert">
          Tes achats sont bloqués
          {view.blockedReason === 'dispute'
            ? ' (contestation de paiement en cours)'
            : ' (solde négatif après un remboursement)'}
          . Écris-nous depuis la page Aide pour régulariser.
        </p>
      )}
      {view.reminder && (
        <p className="panel" role="status" data-testid="octets-reminder">
          Tu as dépensé {formatEuros(view.spentCents)} ce mois-ci
          {view.groupMinor ? ' (avec tes comptes liés)' : ''}. Pense à faire une pause.
        </p>
      )}

      <div className="panel octets-block">
        <h2 className="px-label profile-section">Acheter des Octets</h2>
        {!view.available ? (
          <p className="muted">Les paiements sont indisponibles pour le moment.</p>
        ) : view.country.toUpperCase() !== 'FR' ? (
          <p className="muted">Les achats sont ouverts en France seulement.</p>
        ) : !view.birthMonthSet ? (
          <form
            className="octets-birth"
            onSubmit={(e) => {
              e.preventDefault();
              void saveBirth();
            }}
          >
            <label htmlFor="birth-month">
              Ton mois de naissance (une seule fois, il ne pourra plus être changé)
            </label>
            <input
              id="birth-month"
              type="month"
              className="input"
              value={birth}
              required
              onChange={(e) => setBirth(e.target.value)}
            />
            <button type="submit" className="btn" disabled={busy || !birth}>
              Enregistrer
            </button>
            <p className="muted small">
              Il sert à appliquer les plafonds de dépense : 30 € par mois avant 18 ans (avec
              l’accord de tes parents), 200 € par mois ensuite.
            </p>
          </form>
        ) : (
          <>
            <p className="px-label muted" data-testid="octets-cap">
              Ce mois-ci : {formatEuros(view.spentCents)} sur {formatEuros(view.capCents)}
              {view.groupMinor ? ' (plafond des moins de 18 ans, comptes liés compris)' : ''}
            </p>
            <ul className="octets-bundles">
              {view.bundles.map((b) => (
                <li key={b.code} className="panel">
                  <strong>{b.octets.toLocaleString('fr-FR')} Octets</strong>
                  <span>{formatEuros(b.cents)} TTC</span>
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={
                      busy ||
                      view.blocked ||
                      !waiver ||
                      (needsConsent && !parental) ||
                      b.cents > view.remainingCents
                    }
                    onClick={() => void buy(b.code)}
                    data-testid={`buy-${b.code}`}
                  >
                    Acheter
                  </button>
                </li>
              ))}
            </ul>
            <label className="octets-check">
              <input
                type="checkbox"
                checked={waiver}
                onChange={(e) => setWaiver(e.target.checked)}
              />
              <span>{view.texts.waiver}</span>
            </label>
            {needsConsent && (
              <label className="octets-check">
                <input
                  type="checkbox"
                  checked={parental}
                  onChange={(e) => setParental(e.target.checked)}
                />
                <span>{view.texts.parentalConsent}</span>
              </label>
            )}
            <p className="muted small">
              Paiement sécurisé par Stripe. Prix toutes taxes comprises
              {view.vat.mode === 'franchise' ? ` (${view.vat.mention})` : ''}. Reçu et facture dans{' '}
              <Link to="/achats">Mes achats</Link>. <Link to="/cgv">Conditions de vente</Link>.
            </p>
          </>
        )}
      </div>

      {plusOn && (
        <p className="panel">
          <Link to="/abonnement">Pixpedia+</Link> : des Octets chaque mois, sans pub, une vitrine
          plus grande. Résiliable à tout moment.
        </p>
      )}

      <div className="panel octets-block">
        <h2 className="px-label profile-section">Dépenser mes Octets</h2>
        {SHOP_OFFER_KINDS.filter((k) => offers.some((o) => o.kind === k)).map((k) => (
          <div key={k} className="octets-offer-group">
            <h3 className="octets-offer-kind">{SHOP_OFFER_KIND_LABELS[k]}</h3>
            <ul className="octets-offers">
              {offers
                .filter((o) => o.kind === k)
                .map((o) => (
                  <li key={o.code} className="panel" data-testid={`offer-${o.code}`}>
                    <OfferPreview offer={o} />
                    {o.kind !== 'title' && <strong>{o.name}</strong>}
                    <span>{o.price.toLocaleString('fr-FR')} Octets</span>
                    {o.until && (
                      <span className="muted small">
                        Jusqu’au{' '}
                        {new Date(o.until).toLocaleDateString('fr-FR', {
                          day: 'numeric',
                          month: 'long',
                        })}
                      </span>
                    )}
                    {o.owned ? (
                      <span className="px-label muted">Déjà à toi</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busy || view.blocked || view.octets < o.price}
                        onClick={() => void spend(o.code)}
                      >
                        Prendre
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Aperçu d'une offre : Pix habillé, titre, ou l'objet de profil lui-même. */
function OfferPreview({ offer: o }: { offer: OctetsOffer }) {
  if (o.pix) {
    return <Pix size={3} still outfit={{ [o.pix.slot ?? 'head']: o.pix.code }} label={o.name} />;
  }
  if (o.kind === 'title') return <span className="octets-title">« {o.title} »</span>;
  const ref = o.ref ?? '';
  if (o.kind === 'avatar') return <Avatar avatar={ref} color="#4FE3D1" size={56} label={o.name} />;
  if (o.kind === 'frame') {
    return (
      <FramedAvatar refId={ref}>
        <Avatar avatar="logo" color="#4FE3D1" size={48} />
      </FramedAvatar>
    );
  }
  if (o.kind === 'background') {
    return (
      <span className="shop-look-bg octets-bg-preview">
        <ProfileBackdrop refId={ref} />
      </span>
    );
  }
  return (
    <span className="shop-look-back">
      <span className="shop-look-back-inner">
        <DecorBackOf refId={ref} />
      </span>
    </span>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { formatEuros } from '@pixpedia/shared';
import { api, errorMessage, type SubscriptionView } from '../api';
import { Px } from '../card/pixel';
import { CheckoutDialog } from '../components/CheckoutDialog';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PixLoading } from '../pix/PixMoments';

const dateFr = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Europe/Paris',
      })
    : '';

/**
 * Pixpedia+ (12/12) : abonnement mensuel. Souscription dans le site (formulaire Stripe intégré),
 * résiliation en trois clics (bouton, confirmation, fait) qui garde les avantages jusqu'à la fin
 * du mois payé, reprise, portail Stripe pour la carte et les factures. Les Octets du mois
 * arrivent par le webhook seulement : au retour, on relit quelques fois.
 */
export function Subscription() {
  const [params] = useSearchParams();
  const returned = params.get('paiement');
  const [view, setView] = useState<SubscriptionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    params.get('annule') ? 'Abonnement annulé : rien n’a été débité.' : null,
  );
  const [busy, setBusy] = useState(false);
  const [waiver, setWaiver] = useState(false);
  const [parental, setParental] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [paying, setPaying] = useState<{ clientSecret: string; publishableKey: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      const v = await api<SubscriptionView>('/subscription');
      setView(v);
      return v;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    }
  }, []);

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const v = await load();
      // Retour du paiement : le webhook active l'abonnement, on relit toutes les 2 s (10 fois).
      if (returned && v && !v.active && ++tries < 10) timer = setTimeout(() => void tick(), 2000);
    };
    void tick();
    return () => clearTimeout(timer);
  }, [load, returned]);

  if (error && !view) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;

  const pay = view.payments;
  const sub = view.subscription;
  const needsConsent = (pay.minor || pay.groupMinor) && !pay.parentalConsent;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const subscribe = () =>
    run(async () => {
      const r = await api<
        { url: string } | { url?: undefined; clientSecret: string; publishableKey: string }
      >('/subscription/checkout', {
        method: 'POST',
        body: { withdrawalWaiver: waiver, parentalConsent: parental },
      });
      if (r.url !== undefined) return window.location.assign(r.url);
      setPaying({ clientSecret: r.clientSecret, publishableKey: r.publishableKey });
    });
  const cancel = () =>
    run(async () => {
      await api('/subscription/cancel', { method: 'POST' });
      setConfirmCancel(false);
      setNotice(
        `Abonnement résilié. Tu gardes ${view.name} jusqu’au ${dateFr(sub?.paidUntil)}, puis plus rien ne sera prélevé.`,
      );
      await load();
    });
  const resume = () =>
    run(async () => {
      await api('/subscription/resume', { method: 'POST' });
      setNotice(`${view.name} continue : il se renouvellera le ${dateFr(sub?.paidUntil)}.`);
      await load();
    });
  const portal = () =>
    run(async () => {
      const r = await api<{ url: string }>('/subscription/portal', { method: 'POST' });
      window.location.assign(r.url);
    });

  const perks = [
    `${view.monthlyOctets.toLocaleString('fr-FR')} Octets chaque mois, versés à chaque renouvellement`,
    'Aucune publicité dans le jeu',
    `Le badge ${view.name} à côté de ton pseudo`,
    `Une vitrine de ${view.showcaseSize} cartes sur ton profil, au lieu de 6`,
    ...(view.dailyPack
      ? [
          `${view.dailyPacks} packs abonnés par jour, un toutes les ${view.packIntervalHours} h : ${view.dailyPackCards} cartes aux taux du pack classique, toujours liées à ton compte`,
        ]
      : []),
  ];

  return (
    <section className="plus" data-testid="subscription-page">
      {paying && (
        <CheckoutDialog
          title={`${view.name} · ${formatEuros(view.priceCents)} par mois`}
          {...paying}
          onClose={() => {
            setPaying(null);
            setNotice('Abonnement abandonné : rien n’a été débité.');
            void load();
          }}
        />
      )}
      {confirmCancel && (
        <ConfirmDialog
          title={`Résilier ${view.name} ?`}
          confirmLabel="Résilier"
          pending={busy}
          onConfirm={() => void cancel()}
          onCancel={() => setConfirmCancel(false)}
        >
          <p>
            Tu gardes tous les avantages jusqu’au {dateFr(sub?.paidUntil)}. Ensuite, plus rien ne
            sera prélevé. Tes Octets, tes cartes et tes objets restent à toi.
          </p>
        </ConfirmDialog>
      )}

      <header className="plus-head panel">
        <Px name="crown" color="currentColor" scale={4} />
        <div>
          <h1>{view.name}</h1>
          <p className="plus-price">
            <strong>{formatEuros(view.priceCents)}</strong> par mois, résiliable à tout moment
          </p>
        </div>
      </header>

      {notice && (
        <p className="panel" role="status">
          {notice}
        </p>
      )}
      {returned && (
        <p className="panel" role="status" data-testid="subscription-return">
          {view.active
            ? `Bienvenue dans ${view.name} ! Tes ${view.monthlyOctets} Octets du mois sont arrivés.`
            : 'Paiement reçu par Stripe : ton abonnement s’active dans quelques secondes.'}
        </p>
      )}
      {error && <p className="error">{error}</p>}

      <ul className="plus-perks panel">
        {perks.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>

      <div className="panel plus-state">
        {view.active && sub ? (
          <>
            <p data-testid="subscription-status">
              {sub.cancelAtPeriodEnd
                ? `Résilié : tes avantages s’arrêtent le ${dateFr(sub.paidUntil)}, plus rien ne sera prélevé.`
                : `Actif. Prochain renouvellement le ${dateFr(sub.paidUntil)}.`}
              {sub.status === 'past_due' &&
                ' Le dernier prélèvement a échoué : mets ta carte à jour pour continuer.'}
            </p>
            <div className="pack-buttons">
              {sub.cancelAtPeriodEnd ? (
                <button type="button" className="btn" disabled={busy} onClick={() => void resume()}>
                  Reprendre l’abonnement
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => setConfirmCancel(true)}
                  data-testid="subscription-cancel"
                >
                  Résilier
                </button>
              )}
              {sub.canManage && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => void portal()}
                >
                  Carte et factures
                </button>
              )}
            </div>
          </>
        ) : !view.available ? (
          <p className="muted">Les paiements sont indisponibles pour le moment.</p>
        ) : pay.country.toUpperCase() !== 'FR' ? (
          <p className="muted">{view.name} est ouvert en France seulement.</p>
        ) : !pay.birthMonthSet ? (
          <p>
            Avant de t’abonner, indique ton mois de naissance sur la page{' '}
            <Link to="/octets">Octets</Link> : il sert aux plafonds de dépense.
          </p>
        ) : (
          <>
            {sub && !view.active && sub.paidUntil && (
              <p className="muted small">
                Ton ancien abonnement s’est arrêté le {dateFr(sub.paidUntil)}.
              </p>
            )}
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
            <button
              type="button"
              className="btn plus-cta"
              disabled={
                busy ||
                pay.blocked ||
                !!sub?.live ||
                !waiver ||
                (needsConsent && !parental) ||
                view.priceCents > pay.remainingCents
              }
              onClick={() => void subscribe()}
              data-testid="subscription-subscribe"
            >
              S’abonner pour {formatEuros(view.priceCents)} par mois
            </button>
            {view.priceCents > pay.remainingCents && (
              <p className="muted small">
                Ton plafond de dépense du mois est atteint ({formatEuros(pay.capCents)}).
              </p>
            )}
          </>
        )}
      </div>

      <p className="muted small">
        Paiement par carte, sécurisé par Stripe. Prix toutes taxes comprises
        {pay.vat.mode === 'franchise' ? ` (${pay.vat.mention})` : ''}. Renouvellement chaque mois à
        la même date ; la résiliation prend effet à la fin du mois payé. Les cartes du pack abonné
        sont liées : elles ne se vendent ni ne s’échangent. Reçus et factures dans{' '}
        <Link to="/achats">Mes achats</Link>. <Link to="/cgv">Conditions de vente</Link>.
      </p>
    </section>
  );
}

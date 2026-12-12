import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SUBSCRIPTION_BUNDLE_CODE, SUBSCRIPTION_NAME, formatEuros } from '@pixpedia/shared';
import { api, errorMessage, type PaymentRow, type PaymentsView } from '../api';
import { PixLoading } from '../pix/PixMoments';

const STATUS: Record<string, string> = {
  pending: 'En attente',
  paid: 'Payé',
  failed: 'Échoué',
  refunded: 'Remboursé',
  partially_refunded: 'Remboursé en partie',
  disputed: 'Contesté',
  refused_country: 'Refusé (hors de France), remboursé',
  expired: 'Expiré',
};

/**
 * Mes achats (chantier B) : historique, reçus et factures Stripe, dépense du mois et plafond.
 * Au retour de Stripe (`?paiement=`), le crédit arrive par le webhook : on relit quelques fois.
 */
export function Purchases() {
  const [params] = useSearchParams();
  const returned = params.get('paiement');
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  const [view, setView] = useState<PaymentsView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [h, v] = await Promise.all([
        api<{ payments: PaymentRow[] }>('/payments/history'),
        api<PaymentsView>('/payments/me'),
      ]);
      setRows(h.payments);
      setView(v);
      return h.payments;
    } catch (err) {
      setError(errorMessage(err));
      return [];
    }
  }, []);

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const list = await load();
      const mine = returned ? list.find((r) => String(r.id) === returned) : undefined;
      // Webhook pas encore reçu : on relit toutes les 2 s, 10 fois au plus.
      if (returned && (!mine || mine.status === 'pending') && ++tries < 10) {
        timer = setTimeout(() => void tick(), 2000);
      }
    };
    void tick();
    return () => clearTimeout(timer);
  }, [load, returned]);

  if (error && !rows) return <p className="error">{error}</p>;
  if (!rows || !view) return <PixLoading />;
  const current = returned ? rows.find((r) => String(r.id) === returned) : undefined;

  return (
    <section className="purchases" data-testid="purchases-page">
      <header className="collection-head">
        <h1>Mes achats</h1>
        <p className="px-label">
          Solde : <strong>{view.octets.toLocaleString('fr-FR')}</strong> Octets
        </p>
      </header>
      {returned && (
        <p className="panel" role="status" data-testid="purchase-return">
          {current?.status === 'paid'
            ? `Merci ! ${current.octets.toLocaleString('fr-FR')} Octets ont été ajoutés à ton compte.`
            : 'Paiement reçu par Stripe : tes Octets arrivent dans quelques secondes.'}
        </p>
      )}
      <p className="px-label muted">
        Ce mois-ci : {formatEuros(view.spentCents)} sur {formatEuros(view.capCents)}
      </p>
      {view.reminder && (
        <p className="panel" role="status">
          Tu as dépensé {formatEuros(view.spentCents)} ce mois-ci. Pense à faire une pause.
        </p>
      )}
      {rows.length ? (
        <ul className="purchase-list" data-testid="purchase-list">
          {rows.map((r) => (
            <li key={r.id} className="panel">
              <div>
                {r.bundle === SUBSCRIPTION_BUNDLE_CODE ? (
                  <>
                    <strong>{SUBSCRIPTION_NAME}</strong> (un mois,{' '}
                    {r.octets.toLocaleString('fr-FR')} Octets compris)
                  </>
                ) : (
                  <strong>{r.octets.toLocaleString('fr-FR')} Octets</strong>
                )}{' '}
                · {formatEuros(r.cents)} TTC
                <br />
                <span className="muted small">
                  {new Date(r.paidAt ?? r.createdAt).toLocaleString('fr-FR')} ·{' '}
                  {STATUS[r.status] ?? r.status}
                  {r.refundedCents ? ` (${formatEuros(r.refundedCents)} remboursés)` : ''}
                </span>
              </div>
              <div className="purchase-links">
                {r.receiptUrl && (
                  <a href={r.receiptUrl} target="_blank" rel="noreferrer">
                    Reçu
                  </a>
                )}
                {(r.invoicePdf ?? r.invoiceUrl) && (
                  <a href={(r.invoicePdf ?? r.invoiceUrl)!} target="_blank" rel="noreferrer">
                    Facture{r.invoiceNumber ? ` n° ${r.invoiceNumber}` : ''}
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Aucun achat pour l’instant.</p>
      )}
      <p className="muted small">
        <Link to="/octets">Boutique d’Octets</Link> · <Link to="/cgv">Conditions de vente</Link>
      </p>
    </section>
  );
}
